# StudentGPT — Google Colab T4 + Cloudflare Tunnel + Firebase Setup

This guide runs **`qwen3:8b` (4-bit `Q4_K_M`, ~5.5 GB VRAM)** on a free Google Colab **T4 GPU** behind a **secure FastAPI gateway**, exposes it via **Cloudflare Tunnel**, and stores the live URL in **Firebase Firestore (`config/ai`)** so your website connects automatically without manual URL entry.

> **Update (v2.3): the model is now `qwen3-vl:8b-instruct` (Qwen3-VL-8B, vision).** Use the ready-made notebook
> [`StudentGPT_Colab.ipynb`](StudentGPT_Colab.ipynb). It supersedes the `qwen3:8b` cells below and adds:
> - **Image + document reading.** The website sends resized images and the extracted text of PDF/Word/code/CSV files. Files are stored in Firestore `users/{uid}/files`.
> - **Thinking levels Low / Medium / High.** These use 1k / 3k / 6k output tokens. To use native thinking, set `THINK_MODEL = "qwen3-vl:8b-thinking"`. This needs a second ~6 GB model, so the T4 will swap between models.
> - **Token quotas per account** in Firestore `usage/{uid}`. The gateway reads `users/{uid}.accountType` and needs the service-account key, which is set in Cell 5:
>
>   | accountType | Tokens per window | Resets every |
>   |---|---|---|
>   | Free | 20,000 | 6 h |
>   | Student | 50,000 | 4 h |
>   | Pro / Paid | 120,000 | 2 h |
>   | Tester / Admin | 300,000 | 1 h (minimum) |
>
>   To change the numbers, edit `TIERS` in `studentgpt_colab_backend.py`. After changing `firestore.rules`, re-publish it.

---

## Step 1: Set Firestore Security Rules (One-Time Setup)

1. Open [Firebase Console](https://console.firebase.google.com/) → select project **`fir-eb725`**.
2. Go to **Firestore Database → Rules**.
3. Copy the contents of `firestore.rules` from this repo and click **Publish**.

---

## Step 2: Open Google Colab with T4 GPU

1. Go to [colab.research.google.com](https://colab.research.google.com/) and create a new notebook.
2. Click **Runtime → Change runtime type → T4 GPU → Save**.

---

## Step 3: Install Ollama & Pull `qwen3:8b` (Cell 1)

Run this in **Cell 1**:

```bash
!apt-get update -qq && apt-get install -y -qq zstd
!curl -fsSL https://ollama.com/install.sh | sh
!pip install -q fastapi uvicorn httpx google-auth pydantic

import subprocess, time, os

# Bind Ollama to localhost ONLY so it is never directly reachable from the internet
env = os.environ.copy()
env["OLLAMA_HOST"] = "127.0.0.1:11434"
subprocess.Popen(["ollama", "serve"], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(3)

# Pull fast & precise 8B model (fits comfortably on 15 GB T4 GPU)
!ollama pull qwen3:8b
```

---

## Step 4: Upload & Start the Secure Backend Gateway (Cell 2)

1. Upload `colab/studentgpt_colab_backend.py` to your Colab workspace (left sidebar → **Files** icon → Upload), **or** clone your repo.
2. Set `ALLOWED_ORIGINS` to your actual website origin(s) (e.g., your GitHub Pages URL, Firebase Hosting URL, and/or localhost for testing).
3. Run this in **Cell 2**:

```python
import os, subprocess, time

env = os.environ.copy()
env["FIREBASE_PROJECT_ID"] = "fir-eb725"
env["OLLAMA_MODEL"] = "qwen3:8b"
# Replace with your exact website domain(s), comma-separated, NO trailing slash
env["ALLOWED_ORIGINS"] = (
    "https://y0ungc0d3rvn.github.io,"
    "https://studentgpt.io,"
    "https://www.studentgpt.io,"
    "https://fir-eb725.web.app,"
    "https://fir-eb725.firebaseapp.com"
)

gateway = subprocess.Popen(
    ["uvicorn", "studentgpt_colab_backend:app", "--host", "127.0.0.1", "--port", "8000"],
    env=env,
)
time.sleep(3)
!curl -s http://127.0.0.1:8000/health
```

Expected output: `{"status":"ok","model":"qwen3:8b"}`

---

## Step 5: Start Cloudflare Tunnel & Publish URL to Firebase (Cell 3)

Run this in **Cell 3**:

```python
import re, subprocess, time

# Download cloudflared
!wget -q -O /usr/local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64
!chmod +x /usr/local/bin/cloudflared

tunnel_log = open("/tmp/cloudflared.log", "w")
tunnel = subprocess.Popen(
    ["cloudflared", "tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:8000"],
    stdout=tunnel_log,
    stderr=subprocess.STDOUT,
)

tunnel_url = None
for _ in range(30):
    time.sleep(1)
    with open("/tmp/cloudflared.log") as f:
        match = re.search(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com", f.read())
        if match:
            tunnel_url = match.group(0)
            break

if not tunnel_url:
    raise RuntimeError("Failed to get Cloudflare Tunnel URL. Check /tmp/cloudflared.log")

print("LIVE TUNNEL URL:", tunnel_url)
```

### Saving the URL into Firebase (Pick Option A or Option B)

#### Option A — Automatic from Colab (Recommended for zero copy-paste)
1. In Firebase Console → **Project Settings → Service accounts → Generate new private key**.
2. Upload the JSON file to your private Google Drive (or Colab Secrets), **never commit it to GitHub**.
3. Run this in **Cell 4**:

```python
!pip install -q firebase-admin
import time, firebase_admin
from firebase_admin import credentials, firestore

if not firebase_admin._apps:
    cred = credentials.Certificate("/content/drive/MyDrive/serviceAccountKey.json")  # your path
    firebase_admin.initialize_app(cred)

db = firestore.client()
db.collection("config").document("ai").set({
    "endpoint": tunnel_url,
    "model": "qwen3:8b",
    "updatedAt": int(time.time() * 1000),
})
print("Published tunnel URL to Firestore config/ai!")
```

#### Option B — Zero-Key Manual Save (Firebase Console)
1. Open **Firestore Database → Data**.
2. Create collection **`config`** → document ID **`ai`** with fields:
   - `endpoint` (string): paste the `https://xxxx.trycloudflare.com` URL from Cell 3
   - `model` (string): `qwen3:8b`
3. Your StudentGPT website listens to `config/ai` in real time and connects automatically — no frontend reload needed.

---

## Backend Safety Summary

- **No unauthenticated access:** Every `/api/chat` call requires a valid, email-verified Firebase ID token (`Authorization: Bearer <token>`).
- **Ollama is isolated:** Bound strictly to `127.0.0.1:11434`; only `/health` and `/api/chat` are exposed via Cloudflare Tunnel.
- **Rate limit & GPU guard:** 15 requests/minute per user and max 2 concurrent GPU generations.
- **Prompt & payload protection:** System prompt is locked server-side; client `system` roles are rejected; max 16 messages, 4,000 chars/message, 64 KB body limit, and 1,024 max output tokens.
- **Strict CORS & security headers:** Only allowed origins can call the API; `nosniff`, `DENY`, and `no-store` headers are enforced.
