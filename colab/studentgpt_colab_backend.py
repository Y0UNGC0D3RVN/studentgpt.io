"""
StudentGPT Secure AI Gateway for Google Colab (T4 GPU) - Qwen3-VL edition
-------------------------------------------------------------------------
Runs on 127.0.0.1:8000 in front of Ollama (127.0.0.1:11434).
Expose ONLY this gateway through a tunnel (never expose Ollama directly).

Features:
  * Qwen3-VL-8B vision model: reads images (base64) and documents (extracted text).
  * Thinking levels (low / medium / high) with different token budgets.
  * Per-account token quotas stored in Firestore usage/{uid}:
        Free 6h reset, Student 4h, Pro/Paid 2h, Tester/Admin 1h (2h less per tier, min 1h).
  * Firebase ID-token auth (email_verified), strict CORS, rate limit, GPU concurrency cap.

Environment variables:
  FIREBASE_PROJECT_ID       default fir-eb725
  FIREBASE_SERVICE_ACCOUNT  path to the service-account JSON (enables tiers + persistent quotas).
                            Without it, everyone is treated as Free and quotas live in memory.
  OLLAMA_MODEL              default qwen3-vl:8b-instruct (used for every level)
  OLLAMA_THINK_MODEL        optional, e.g. qwen3-vl:8b-thinking. If set, Medium/High use it with
                            native thinking. If empty, Medium/High prompt OLLAMA_MODEL to reason
                            inside <think> tags (one model in VRAM = no model swapping on a T4).
  NUM_CTX                   default 16384 (kept fixed: changing it per request reloads the model)
  ALLOWED_ORIGINS           comma-separated frontend origins
"""

import asyncio
import base64
import binascii
import json
import os
import time
from collections import defaultdict, deque
from typing import Literal

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token
from pydantic import BaseModel, Field, field_validator

# ---------------------------------------------------------------- configuration
FIREBASE_PROJECT_ID = os.getenv("FIREBASE_PROJECT_ID", "fir-eb725")
SERVICE_ACCOUNT_PATH = os.getenv("FIREBASE_SERVICE_ACCOUNT", "")
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434/api/chat")
MODEL_NAME = os.getenv("OLLAMA_MODEL", "qwen3-vl:8b-instruct")
THINK_MODEL = os.getenv("OLLAMA_THINK_MODEL", "").strip()
NUM_CTX = int(os.getenv("NUM_CTX", "16384"))

RAW_ORIGINS = os.getenv(
    "ALLOWED_ORIGINS",
    "https://y0ungc0d3rvn.github.io,https://studentgpt.io,https://www.studentgpt.io,"
    "https://fir-eb725.web.app,https://fir-eb725.firebaseapp.com",
)
ALLOWED_ORIGINS = [o.strip().rstrip("/") for o in RAW_ORIGINS.split(",") if o.strip()]

RATE_LIMIT_REQUESTS = int(os.getenv("RATE_LIMIT_REQUESTS", "15"))
RATE_LIMIT_WINDOW_SEC = int(os.getenv("RATE_LIMIT_WINDOW_SEC", "60"))
MAX_CONCURRENT_GENERATIONS = int(os.getenv("MAX_CONCURRENT_GENERATIONS", "2"))

MAX_BODY_BYTES = 14 * 1024 * 1024          # images make requests large
MAX_INPUT_MESSAGES = 100
MAX_CONTEXT_MESSAGES = 12
MAX_CHARS_PER_MESSAGE = 16000
MAX_IMAGES_PER_REQUEST = 4
MAX_IMAGE_BYTES = 3 * 1024 * 1024
MAX_ATTACHMENTS_PER_MESSAGE = 6
MAX_DOC_CHARS_PER_FILE = 60000
MAX_DOC_CHARS_TOTAL = 60000
TOKENS_PER_IMAGE = 1100                     # ~1024px image on Qwen3-VL
CHARS_PER_TOKEN = 3.2                       # conservative estimate

# Token quota per account tier. reset window: Free 6h, minus 2h for each tier up (minimum 1h).
TIERS = {
    "free":    {"label": "Free",    "limit": 20000,  "reset_hours": 6},
    "student": {"label": "Student", "limit": 50000,  "reset_hours": 4},
    "pro":     {"label": "Pro",     "limit": 120000, "reset_hours": 2},
    "tester":  {"label": "Tester",  "limit": 300000, "reset_hours": 1},
}
TIER_ALIASES = {"paid": "pro", "admin": "tester", "basic": "free"}

THINKING_LEVELS = {
    # num_predict covers thinking + answer, so higher levels spend more tokens.
    "low":    {"num_predict": 1024, "think": False},
    "medium": {"num_predict": 3072, "think": True,
               "prompt": "Before answering, reason briefly (at most ~250 words) inside <think></think> tags, "
                         "then give the final answer after the closing tag."},
    "high":   {"num_predict": 6144, "think": True,
               "prompt": "Before answering, reason carefully and thoroughly step by step inside <think></think> "
                         "tags, check your work, then give the final answer after the closing tag."},
}

LANGUAGES = {
    "en": "English", "es": "Spanish", "vi": "Vietnamese", "zh": "Chinese (Simplified)",
    "ko": "Korean", "ja": "Japanese", "fr": "French", "de": "German",
}

SYSTEM_PROMPT = (
    "You are StudentGPT, a concise and accurate AI study assistant for mathematics, coding, research, "
    "and documentation. You can see images and read documents the user attaches (given inside <file> tags). "
    "Match response length to the question: for greetings, yes/no, or simple factual questions, answer in "
    "1-3 sentences. Avoid filler. If something is uncertain, say so."
)

# ---------------------------------------------------------------- firestore (optional)
_fs = None
if SERVICE_ACCOUNT_PATH and os.path.exists(SERVICE_ACCOUNT_PATH):
    try:
        import firebase_admin
        from firebase_admin import credentials, firestore

        if not firebase_admin._apps:
            firebase_admin.initialize_app(credentials.Certificate(SERVICE_ACCOUNT_PATH))
        _fs = firestore.client()
        print("[gateway] Firestore quotas enabled.")
    except Exception as exc:  # pragma: no cover - environment specific
        print("[gateway] Firestore unavailable, using in-memory quotas:", exc)
else:
    print("[gateway] FIREBASE_SERVICE_ACCOUNT not set: everyone is Free, quotas kept in memory.")

_mem_usage: dict[str, dict] = {}
_usage_locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)


def _now_ms() -> int:
    return int(time.time() * 1000)


def _tier_key(raw) -> str:
    key = str(raw or "free").strip().lower()
    key = TIER_ALIASES.get(key, key)
    return key if key in TIERS else "free"


def _read_user_state_sync(uid: str) -> tuple[str, dict]:
    if _fs is None:
        return "free", dict(_mem_usage.get(uid, {}))
    profile = _fs.collection("users").document(uid).get()
    tier = _tier_key((profile.to_dict() or {}).get("accountType") if profile.exists else None)
    usage = _fs.collection("usage").document(uid).get()
    return tier, (usage.to_dict() or {}) if usage.exists else {}


def _write_usage_sync(uid: str, data: dict) -> None:
    if _fs is None:
        _mem_usage[uid] = dict(data)
        return
    _fs.collection("usage").document(uid).set(data)


def _normalize_window(tier: str, usage: dict) -> dict:
    """Return the current window, starting fresh if the previous one expired."""
    cfg = TIERS[tier]
    window_ms = cfg["reset_hours"] * 3600 * 1000
    start = int(usage.get("windowStart") or 0)
    used = int(usage.get("used") or 0)
    if not start or _now_ms() >= start + window_ms:
        start, used = 0, 0
    return {
        "tier": tier,
        "tierLabel": cfg["label"],
        "used": used,
        "limit": cfg["limit"],
        "windowHours": cfg["reset_hours"],
        "windowStart": start,
        "resetAt": (start + window_ms) if start else None,
    }


async def get_usage(uid: str) -> dict:
    tier, usage = await asyncio.to_thread(_read_user_state_sync, uid)
    return _normalize_window(tier, usage)


async def add_usage(uid: str, tokens: int) -> dict:
    tokens = max(0, int(tokens))
    async with _usage_locks[uid]:
        state = await get_usage(uid)
        if not state["windowStart"]:
            state["windowStart"] = _now_ms()
            state["resetAt"] = state["windowStart"] + state["windowHours"] * 3600 * 1000
        state["used"] += tokens
        await asyncio.to_thread(
            _write_usage_sync,
            uid,
            {"used": state["used"], "windowStart": state["windowStart"], "tier": state["tier"],
             "updatedAt": _now_ms()},
        )
        return state


# ---------------------------------------------------------------- app & middleware
app = FastAPI(title="StudentGPT Secure Gateway", docs_url=None, redoc_url=None, openapi_url=None)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    msg = "; ".join(e.get("msg", "Invalid request") for e in exc.errors())
    return JSONResponse(status_code=422, content={"detail": msg})


app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=r"^http://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    max_age=600,
)


@app.middleware("http")
async def security_headers_and_size_limit(request: Request, call_next):
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            too_big = int(content_length) > MAX_BODY_BYTES
        except ValueError:
            return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})
        if too_big:
            return JSONResponse(status_code=413, content={"detail": "Upload too large (max ~14 MB per message)."})

    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Cache-Control"] = "no-store"
    return response


# ---------------------------------------------------------------- auth & limits
_google_req = google_requests.Request()
_rate_buckets: dict[str, deque[float]] = defaultdict(deque)
_gpu_semaphore = asyncio.Semaphore(MAX_CONCURRENT_GENERATIONS)


async def verify_user(authorization: str | None = Header(default=None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing authentication token.")
    token = authorization.split(" ", 1)[1].strip()
    if not token or len(token) > 4096:
        raise HTTPException(status_code=401, detail="Invalid authentication token.")
    try:
        claims = await asyncio.to_thread(
            id_token.verify_firebase_token, token, _google_req, audience=FIREBASE_PROJECT_ID
        )
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired session. Please sign in again.")
    if not claims or not claims.get("email_verified", False):
        raise HTTPException(status_code=403, detail="Verified email required.")
    uid = claims.get("user_id") or claims.get("sub")
    if not uid:
        raise HTTPException(status_code=401, detail="Invalid user identity.")
    return {"uid": uid, "email": claims.get("email", "")}


async def rate_limited_user(user: dict = Depends(verify_user)) -> dict:
    now = time.monotonic()
    bucket = _rate_buckets[user["uid"]]
    while bucket and (now - bucket[0]) > RATE_LIMIT_WINDOW_SEC:
        bucket.popleft()
    if len(bucket) >= RATE_LIMIT_REQUESTS:
        raise HTTPException(status_code=429, detail="Rate limit exceeded. Please wait a moment.")
    bucket.append(now)
    return user


# ---------------------------------------------------------------- schema
class Attachment(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    text: str = Field(default="", max_length=MAX_DOC_CHARS_PER_FILE)


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(default="", max_length=MAX_CHARS_PER_MESSAGE)
    images: list[str] = Field(default_factory=list, max_length=MAX_IMAGES_PER_REQUEST)
    attachments: list[Attachment] = Field(default_factory=list, max_length=MAX_ATTACHMENTS_PER_MESSAGE)

    @field_validator("content")
    @classmethod
    def strip_content(cls, v: str) -> str:
        return v.strip()

    @field_validator("images")
    @classmethod
    def check_images(cls, images: list[str]) -> list[str]:
        cleaned = []
        for img in images:
            data = img.split(",", 1)[1] if img.startswith("data:") else img
            try:
                raw = base64.b64decode(data, validate=True)
            except (binascii.Error, ValueError):
                raise ValueError("Image is not valid base64.")
            if len(raw) > MAX_IMAGE_BYTES:
                raise ValueError("Image too large (max 3 MB after resizing).")
            if not (raw[:3] == b"\xff\xd8\xff" or raw[:8] == b"\x89PNG\r\n\x1a\n" or raw[8:12] == b"WEBP"):
                raise ValueError("Only JPEG, PNG or WebP images are supported.")
            cleaned.append(data)
        return cleaned


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(..., min_length=1, max_length=MAX_INPUT_MESSAGES)
    temperature: float = Field(default=0.3, ge=0.0, le=0.9)
    thinking: Literal["low", "medium", "high"] = "low"
    language: str = Field(default="en", max_length=8)


# ---------------------------------------------------------------- prompt building
def _message_text(m: ChatMessage) -> str:
    parts = [m.content] if m.content else []
    for a in m.attachments:
        body = a.text.strip() or "(no readable text was extracted from this file)"
        parts.append(f'<file name="{a.name.replace(chr(34), "")}">\n{body}\n</file>')
    return "\n\n".join(parts)


def _estimate_tokens(text: str, images: int = 0) -> int:
    return int(len(text) / CHARS_PER_TOKEN) + images * TOKENS_PER_IMAGE + 8


def _build_context(messages: list[ChatMessage], num_predict: int) -> tuple[list[dict], int]:
    """Newest-first packing into the fixed context window. Returns (ollama messages, estimated prompt tokens)."""
    budget = NUM_CTX - num_predict - 600  # system prompt + margin
    doc_chars = 0
    images_left = MAX_IMAGES_PER_REQUEST
    packed: list[dict] = []
    used = 0
    for idx, m in enumerate(reversed(messages[-MAX_CONTEXT_MESSAGES:])):
        is_latest = idx == 0
        attachments = []
        for a in m.attachments:
            room = MAX_DOC_CHARS_TOTAL - doc_chars
            if room <= 0:
                break
            text = a.text[:room]
            doc_chars += len(text)
            attachments.append(Attachment(name=a.name, text=text))
        m2 = ChatMessage(role=m.role, content=m.content, attachments=attachments)
        text = _message_text(m2)
        images = m.images[:images_left] if m.role == "user" else []
        cost = _estimate_tokens(text, len(images))
        if used + cost > budget:
            if not is_latest:
                break
            # Latest message must fit: shrink its text from the end.
            max_chars = max(500, int((budget - len(images) * TOKENS_PER_IMAGE) * CHARS_PER_TOKEN))
            text = text[:max_chars] + "\n…(truncated to fit the context window)"
            cost = _estimate_tokens(text, len(images))
        if not text and not images:
            continue
        entry = {"role": m.role, "content": text or "(see image)"}
        if images:
            entry["images"] = images
            images_left -= len(images)
        packed.append(entry)
        used += cost
    packed.reverse()
    return packed, used


# ---------------------------------------------------------------- endpoints
@app.get("/health")
async def health():
    return {
        "status": "ok",
        "model": MODEL_NAME,
        "thinkModel": THINK_MODEL or MODEL_NAME,
        "vision": True,
        "quotas": "firestore" if _fs is not None else "memory",
    }


@app.get("/api/usage")
async def usage(user: dict = Depends(verify_user)):
    return await get_usage(user["uid"])


class _ThinkSplitter:
    """Splits a streamed text into thinking (<think>...</think>) and answer parts."""

    OPEN, CLOSE = "<think>", "</think>"

    def __init__(self):
        self.buf = ""
        self.in_think = False

    def feed(self, text: str) -> list[tuple[str, str]]:
        self.buf += text
        out: list[tuple[str, str]] = []
        while self.buf:
            tag = self.CLOSE if self.in_think else self.OPEN
            pos = self.buf.find(tag)
            if pos >= 0:
                if pos:
                    out.append(("think" if self.in_think else "token", self.buf[:pos]))
                self.buf = self.buf[pos + len(tag):]
                self.in_think = not self.in_think
                continue
            # keep a possible partial tag at the end
            keep = 0
            for k in range(min(len(tag) - 1, len(self.buf)), 0, -1):
                if tag.startswith(self.buf[-k:]):
                    keep = k
                    break
            emit = self.buf[: len(self.buf) - keep]
            if emit:
                out.append(("think" if self.in_think else "token", emit))
            self.buf = self.buf[len(self.buf) - keep:]
            break
        return out

    def flush(self) -> list[tuple[str, str]]:
        rest, self.buf = self.buf, ""
        return [("think" if self.in_think else "token", rest)] if rest else []


def _sse(obj) -> str:
    return f"data: {json.dumps(obj, ensure_ascii=False)}\n\n"


@app.post("/api/chat")
async def chat(payload: ChatRequest, user: dict = Depends(rate_limited_user)):
    last = payload.messages[-1]
    if last.role != "user":
        raise HTTPException(status_code=400, detail="Last message must be from the user.")
    if not last.content and not last.images and not last.attachments:
        raise HTTPException(status_code=400, detail="Message is empty.")
    if sum(len(m.images) for m in payload.messages) > MAX_IMAGES_PER_REQUEST * 3:
        raise HTTPException(status_code=400, detail="Too many images in this conversation request.")

    uid = user["uid"]
    state = await get_usage(uid)
    remaining = state["limit"] - state["used"]
    if remaining <= 0:
        return JSONResponse(
            status_code=429,
            content={"detail": "Token limit reached. Please try again after the reset.", "usage": state},
        )

    level = THINKING_LEVELS[payload.thinking]
    num_predict = max(64, min(level["num_predict"], remaining))
    context, prompt_estimate = _build_context(payload.messages, num_predict)

    language = LANGUAGES.get(payload.language.lower(), "English")
    system = (
        SYSTEM_PROMPT
        + f" The user's interface language is {language}: reply in the language the user writes in;"
        f" if that is unclear, use {language}."
    )
    use_native_think = level["think"] and bool(THINK_MODEL)
    model = THINK_MODEL if use_native_think else MODEL_NAME
    if level["think"] and not use_native_think:
        system += " " + level["prompt"]
    elif not level["think"]:
        system += " Answer directly without showing your reasoning."

    ollama_payload = {
        "model": model,
        "messages": [{"role": "system", "content": system}] + context,
        "stream": True,
        "keep_alive": "60m",
        "options": {"temperature": payload.temperature, "num_predict": num_predict, "num_ctx": NUM_CTX},
    }
    if use_native_think:
        ollama_payload["think"] = True

    async def stream_response():
        charged = False
        streamed_chars = 0
        try:
            try:
                await asyncio.wait_for(_gpu_semaphore.acquire(), timeout=30.0)
            except asyncio.TimeoutError:
                yield _sse({"error": "Server is busy. Try again shortly."})
                return

            try:
                splitter = _ThinkSplitter()
                timeout = httpx.Timeout(connect=10.0, read=300.0, write=30.0, pool=10.0)
                async with httpx.AsyncClient(timeout=timeout) as client:
                    async with client.stream("POST", OLLAMA_URL, json=ollama_payload) as resp:
                        if resp.status_code != 200:
                            body = (await resp.aread()).decode("utf-8", "ignore")[:300]
                            print("[gateway] Ollama error:", resp.status_code, body)
                            yield _sse({"error": "AI engine returned an error."})
                            return
                        async for line in resp.aiter_lines():
                            if not line:
                                continue
                            try:
                                chunk = json.loads(line)
                            except json.JSONDecodeError:
                                continue
                            msg = chunk.get("message", {}) or {}
                            if msg.get("thinking"):
                                streamed_chars += len(msg["thinking"])
                                yield _sse({"think": msg["thinking"]})
                            content = msg.get("content", "")
                            if content:
                                streamed_chars += len(content)
                                for kind, text in splitter.feed(content):
                                    yield _sse({kind: text})
                            if chunk.get("done"):
                                for kind, text in splitter.flush():
                                    yield _sse({kind: text})
                                tokens = int(chunk.get("prompt_eval_count") or 0) + int(chunk.get("eval_count") or 0)
                                new_state = await add_usage(uid, tokens or prompt_estimate)
                                charged = True
                                yield _sse({"usage": new_state, "tokens": tokens})
                                break
                yield "data: [DONE]\n\n"
            finally:
                _gpu_semaphore.release()
        except Exception as exc:
            print("[gateway] generation error:", repr(exc))
            yield _sse({"error": "Generation interrupted. Please try again."})
        finally:
            if not charged and streamed_chars:
                # Client stopped or stream broke: charge an estimate so Stop isn't a free bypass.
                estimate = prompt_estimate + int(streamed_chars / CHARS_PER_TOKEN)
                asyncio.get_event_loop().create_task(add_usage(uid, estimate))

    return StreamingResponse(
        stream_response(),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no"},
    )
