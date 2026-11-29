"""
StudentGPT Secure AI Gateway for Google Colab (T4 GPU)
------------------------------------------------------
Runs locally on 127.0.0.1:8000 in front of Ollama (127.0.0.1:11434).
Expose ONLY this gateway via Cloudflare Tunnel (never expose Ollama directly).

Security controls:
  1. Verifies Firebase ID tokens (RS256 + email_verified) using Google's public certs.
  2. Enforces strict CORS allowlist (no wildcard).
  3. Per-user sliding-window rate limiting + global GPU concurrency cap.
  4. Server-enforced system prompt (client cannot inject/override system messages).
  5. Strict message count, character length, body size, and token generation limits.
  6. Security headers + sanitized error responses.
"""

import asyncio
import json
import os
import time
from collections import defaultdict, deque
from typing import Literal

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token
from pydantic import BaseModel, Field, field_validator

# ---- Configuration (override via environment variables in Colab) ----
FIREBASE_PROJECT_ID = os.getenv("FIREBASE_PROJECT_ID", "fir-eb725")
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434/api/chat")
MODEL_NAME = os.getenv("OLLAMA_MODEL", "qwen3:8b")

# Comma-separated list of allowed frontend origins (NO trailing slash).
# Example: "https://yourusername.github.io,https://fir-eb725.web.app,http://127.0.0.1:5500"
RAW_ORIGINS = os.getenv(
    "ALLOWED_ORIGINS",
    "https://y0ungc0d3rvn.github.io,https://studentgpt.io,https://www.studentgpt.io,"
    "https://fir-eb725.web.app,https://fir-eb725.firebaseapp.com",
)
ALLOWED_ORIGINS = [o.strip().rstrip("/") for o in RAW_ORIGINS.split(",") if o.strip()]

RATE_LIMIT_REQUESTS = int(os.getenv("RATE_LIMIT_REQUESTS", "15"))  # per window
RATE_LIMIT_WINDOW_SEC = int(os.getenv("RATE_LIMIT_WINDOW_SEC", "60"))
MAX_CONCURRENT_GENERATIONS = int(os.getenv("MAX_CONCURRENT_GENERATIONS", "2"))
MAX_BODY_BYTES = 64 * 1024  # 64 KB
MAX_MESSAGES = 16
MAX_CHARS_PER_MESSAGE = 4000
MAX_TOTAL_CHARS = 24000
MAX_OUTPUT_TOKENS = 1024

SYSTEM_PROMPT = (
    "You are StudentGPT, a precise and fast AI study assistant for mathematics, "
    "coding, research, and documentation. Give direct, accurate, concise answers. "
    "Match your response length to the question (keep greetings brief). "
    "If something is uncertain, state it clearly. /no_think"
)

# ---- App & Middleware ----
app = FastAPI(title="StudentGPT Secure Gateway", docs_url=None, redoc_url=None, openapi_url=None)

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
            if int(content_length) > MAX_BODY_BYTES:
                raise HTTPException(status_code=413, detail="Request payload too large.")
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid Content-Length header.")

    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Cache-Control"] = "no-store"
    return response


# ---- Auth, Rate Limit & Concurrency ----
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
            id_token.verify_firebase_token,
            token,
            _google_req,
            audience=FIREBASE_PROJECT_ID,
        )
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired session. Please sign in again.")

    if not claims or not claims.get("email_verified", False):
        raise HTTPException(status_code=403, detail="Verified email required.")

    uid = claims.get("user_id") or claims.get("sub")
    if not uid:
        raise HTTPException(status_code=401, detail="Invalid user identity.")

    # Sliding-window per-user rate limit
    now = time.monotonic()
    bucket = _rate_buckets[uid]
    while bucket and (now - bucket[0]) > RATE_LIMIT_WINDOW_SEC:
        bucket.popleft()
    if len(bucket) >= RATE_LIMIT_REQUESTS:
        raise HTTPException(
            status_code=429,
            detail="Rate limit exceeded. Please wait a moment before sending another message.",
        )
    bucket.append(now)
    return {"uid": uid, "email": claims.get("email", "")}


# ---- Request Schema ----
class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=MAX_CHARS_PER_MESSAGE)

    @field_validator("content")
    @classmethod
    def strip_and_check(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Message content cannot be empty.")
        return cleaned


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(..., min_length=1, max_length=MAX_MESSAGES)
    temperature: float = Field(default=0.3, ge=0.0, le=0.9)


# ---- Endpoints ----
@app.get("/health")
async def health():
    return {"status": "ok", "model": MODEL_NAME}


@app.post("/api/chat")
async def chat(payload: ChatRequest, user: dict = Depends(verify_user)):
    total_chars = sum(len(m.content) for m in payload.messages)
    if total_chars > MAX_TOTAL_CHARS:
        raise HTTPException(status_code=400, detail="Conversation context is too long.")

    if payload.messages[-1].role != "user":
        raise HTTPException(status_code=400, detail="Last message must be from the user.")

    ollama_messages = [{"role": "system", "content": SYSTEM_PROMPT}] + [
        {"role": m.role, "content": m.content} for m in payload.messages
    ]

    ollama_payload = {
        "model": MODEL_NAME,
        "messages": ollama_messages,
        "stream": True,
        "think": False,  # Fast, direct answers for Qwen3 on T4
        "keep_alive": "60m",  # Keep model hot in T4 VRAM so replies stay instant
        "options": {
            "temperature": payload.temperature,
            "num_predict": MAX_OUTPUT_TOKENS,
            "num_ctx": 4096,
        },
    }

    async def stream_response():
        try:
            await asyncio.wait_for(_gpu_semaphore.acquire(), timeout=20.0)
        except asyncio.TimeoutError:
            yield f"data: {json.dumps({'error': 'Server is busy. Please try again in a few seconds.'})}\n\n"
            return

        try:
            timeout = httpx.Timeout(connect=10.0, read=120.0, write=10.0, pool=10.0)
            async with httpx.AsyncClient(timeout=timeout) as client:
                async with client.stream("POST", OLLAMA_URL, json=ollama_payload) as resp:
                    if resp.status_code != 200:
                        yield f"data: {json.dumps({'error': 'AI engine returned an error.'})}\n\n"
                        return

                    async for line in resp.aiter_lines():
                        if not line:
                            continue
                        try:
                            chunk = json.loads(line)
                        except json.JSONDecodeError:
                            continue

                        token = chunk.get("message", {}).get("content", "")
                        if token:
                            yield f"data: {json.dumps({'token': token})}\n\n"
                        if chunk.get("done"):
                            break

            yield "data: [DONE]\n\n"
        except Exception:
            yield f"data: {json.dumps({'error': 'Generation interrupted. Please try again.'})}\n\n"
        finally:
            _gpu_semaphore.release()

    return StreamingResponse(
        stream_response(),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no"},
    )
