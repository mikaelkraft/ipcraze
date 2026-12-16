# Self-Hosting IPcraze (Frontend & Backend)

IPcraze ships with two compatible runtimes so you can deploy it either as a **split high-concurrency stack** (recommended for production) or as a **single all-in-one Node.js service**:

1. **Split Production Stack (Recommended)**:
   - **Backend (`proxy_service/`)**: Python 3.14 + FastAPI + `aiohttp`/`asyncio` + `aiohttp-socks` on port `8000` (REST API + Prometheus `/metrics`) and port `8080` (drop-in HTTP/HTTPS `CONNECT` Forward Proxy Gateway), backed by WAL-mode SQLite persistence.
   - **Frontend (`app/` + `components/`)**: Next.js 15 Control Plane on port `3000` connected to your FastAPI endpoint.
2. **All-in-One Single Service**:
   - Deploy only the Next.js app (`npm run build && npm run start` on port `3000`). Its `/api/v1/*` routes include a built-in Node.js runtime engine with atomic JSON persistence (`.data/ipcraze-state.json`), background sweeping, rate limiting, SSRF defense, `/api/v1/metrics`, and Telegram/Discord alerts.

---

## 1. Environment Configuration (`.env`)

Copy the example templates before starting either service (never commit `.env` with real secrets; `.gitignore` preserves `.env.example` only):

```bash
# Project root (Next.js frontend / all-in-one runtime)
cp .env.example .env

# FastAPI microservice directory (when running Python backend standalone)
cp proxy_service/.env.example proxy_service/.env
```

### What Your `.env` Should Contain

```dotenv
# ------------------------------------------------------------------
# Core Authentication (Must match on backend if both runtimes run)
# ------------------------------------------------------------------
PROXY_POOL_API_KEY="ipc_admin_replace_with_strong_random_secret"
APP_URL="https://app.yourdomain.com"

# ------------------------------------------------------------------
# Access Mode & Minimal-Management Retention
# ------------------------------------------------------------------
TENANT_MODE="team"
INACTIVE_TTL_DAYS=90
AUTO_EVICT_INACTIVE=true
EXPOSE_SOURCES=false

# ------------------------------------------------------------------
# Persistence, Sweeper, Rate Limiting & SSRF Guard
# ------------------------------------------------------------------
# Python uses STATE_DB_PATH (SQLite WAL); Node.js uses STATE_FILE_PATH (atomic JSON)
STATE_DB_PATH="data/ipcraze.db"
STATE_FILE_PATH=".data/ipcraze-state.json"
HEALTH_SWEEP_INTERVAL_SEC=180

TENANT_RPM_LIMIT=120
SELF_SERVICE_RPM_LIMIT=12
MAX_TENANTS=500
SESSION_TTL_SEC=900
ALLOW_PRIVATE_RELAY=false

# ------------------------------------------------------------------
# Drop-in HTTP/HTTPS Forward Proxy Gateway (FastAPI Backend)
# ------------------------------------------------------------------
PROXY_GATEWAY_ENABLED=true
PROXY_GATEWAY_HOST="0.0.0.0"
PROXY_GATEWAY_PORT=8080

# ------------------------------------------------------------------
# Low-Pool Alerts (Telegram Bot API and/or Discord Webhook)
# ------------------------------------------------------------------
TELEGRAM_BOT_TOKEN=""
TELEGRAM_CHAT_ID=""
DISCORD_WEBHOOK_URL=""
ALERT_COOLDOWN_SEC=900

# ------------------------------------------------------------------
# Echo Validation, Concurrency & Bounded Memory Limits
# ------------------------------------------------------------------
ECHO_URL="https://api.ipify.org?format=json"
ECHO_VALIDATION_MODE="auto"
VALIDATION_TIMEOUT_SEC=4.0
MAX_CONCURRENCY=35

MIN_POOL_SIZE=12
MAX_POOL_SIZE=150
QUARANTINE_TTL_SEC=900
MAX_QUARANTINE_ENTRIES=2000
MAX_AUDIT_EVENTS=250
MAX_CANDIDATES_PER_SCRAPE=400

# Comma-separated browser origins allowed to call FastAPI (use your UI origin in prod)
CORS_ORIGINS="https://app.yourdomain.com"
```

---

## 2. Hosting the Python FastAPI Backend (`proxy_service/`)

> **Critical Worker Rule:** Always run FastAPI with **1 worker** (`--workers 1`, the default in `proxy_service/Dockerfile`). While SQLite persists pool config, tenants, proxies, and quarantine across restarts, live rotation cursors, sticky session bindings, and per-tenant rate buckets live in bounded in-process memory (`ProxyPoolManager`).

### Option A — Docker (VPS, Railway, Fly.io, Render, Cloud Run)

```bash
docker build -t ipcraze-fastapi ./proxy_service

docker run -d \
  --name ipcraze-api \
  --restart unless-stopped \
  -p 8000:8000 \
  -p 8080:8080 \
  -v ipcraze_data:/app/data \
  --env-file ./proxy_service/.env \
  ipcraze-fastapi
```

### Option B — Bare-Metal VPS (`venv` + `uvicorn`)

```bash
cd proxy_service
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"

# Optional: verify unit tests before starting
pytest -v

# Bind to localhost when placing Caddy or Nginx in front
ipcraze --host 127.0.0.1 --port 8000
# (or: uvicorn ipcraze.main:app --host 127.0.0.1 --port 8000)
```

Verify the backend and metrics endpoint are healthy:

```bash
curl -s http://127.0.0.1:8000/health
# {"status":"ok","service":"ipcraze"}

curl -s http://127.0.0.1:8000/metrics | head -n 10
# Prometheus gauges/counters (ipcraze_healthy_proxies, ipcraze_leases_total, ...)
```

---

## 3. Hosting the Next.js Control Plane Frontend

### Option A — Render Free Tier + Neon PostgreSQL ($0/mo, All-in-One, No Credit Card)

IPcraze ships with a ready-to-use `render.yaml` Blueprint, automatic Neon PostgreSQL persistence, and dual-layer Render keep-awake:

1. Create a free PostgreSQL database at [Neon Console](https://console.neon.tech) and copy your pooled `DATABASE_URL` (`postgresql://...?sslmode=require`).
2. Push your repo to GitHub, then open [Render Dashboard → New → Blueprint](https://dashboard.render.com/blueprints) and connect your repository (or create a **New Web Service** with Build Command `npm ci --include=dev && npm run build`, Start Command `npm run start`, and Health Check Path `/api/health`).
3. Set your Render **Environment** secrets:
   - `DATABASE_URL` (your Neon PostgreSQL connection string — IPcraze auto-creates the `ipcraze_state` table and persists all tenants, key hashes, billing plans, and config across restarts/redeploys)
   - `PROXY_POOL_API_KEY`, `PASSCODE_VAULT_SECRET`, `CRON_SECRET`, and optionally `APP_URL`, `RESEND_API_KEY`, Stripe/PayPal/Flutterwave, or Telegram/Discord keys.
4. **24/7 Keep-Awake (Prevents Render Free 15m Sleep):**
   - **Built-in Keep-Awake:** Enabled automatically on Render (`KEEP_AWAKE_ENABLED=true`) using Render's `RENDER_EXTERNAL_URL` to ping `/api/health` every 10 minutes.
   - **External Cron Job (FastCron / cron-job.org — Recommended):**
     - **URL:** `https://<your-app>.onrender.com/api/v1/cron?mode=ping` (or `/api/v1/cron` to also trigger proxy sweeps; `/api/health` works without a header for basic keep-awake)
     - **Method:** `GET`
     - **Schedule:** Every `10` minutes (`*/10 * * * *`)
     - **Custom Header:** `X-Cron-Secret: <your CRON_SECRET>` (or `Authorization: Bearer <your CRON_SECRET>`) — keeps Render warm 24/7 and enforces billing grace periods & inactivity pruning automatically.

### Option A2 — Two-Way Hosting: Cloudflare Pages (`pages.dev`) Frontend + Render Backend ($0/mo)

Serve the Control Plane UI from Cloudflare's global CDN (`*.pages.dev`) while Render runs the API + Neon PostgreSQL backend:

1. **Deploy the Backend on Render** using `render.yaml` and set:
   - `DATABASE_URL` (Neon pooled URL)
   - `PROXY_POOL_API_KEY`, `PASSCODE_VAULT_SECRET`, `CRON_SECRET`
   - `APP_URL=https://<your-project>.pages.dev`
   - `CORS_ORIGINS=https://<your-project>.pages.dev`
2. **Deploy the Frontend on Cloudflare Pages** (Connect GitHub repo `mikaelkraft/ipcraze`):
   - **Build command:** `npm run build:pages`
   - **Build output directory:** `out`
   - **Environment variable (Cloudflare Pages only):** `NEXT_PUBLIC_API_BASE_URL=https://<your-render-service>.onrender.com/api/v1`
3. **Keep-Awake Cron:** Point your external cron (every 10 min) to `https://<your-render-service>.onrender.com/api/v1/cron?mode=ping` with header `X-Cron-Secret: <CRON_SECRET>`.

### Option B — Node.js / VPS (e.g. Oracle Cloud Always Free)

```bash
npm install
npm run build
npm run start
# Serves the Control Plane on port 3000 (or $PORT)
```

### Option C — Docker (`docker-compose.yml` for Both Front & Back)

Place this at the root of your VPS if running both containers together:

```yaml
services:
  ipcraze-api:
    build: ./proxy_service
    restart: unless-stopped
    ports:
      - "127.0.0.1:8000:8000"
      - "8080:8080"
    volumes:
      - ipcraze_api_data:/app/data
    env_file:
      - ./proxy_service/.env

  ipcraze-ui:
    image: node:22-alpine
    working_dir: /app
    restart: unless-stopped
    volumes:
      - .:/app
      - ipcraze_ui_data:/app/.data
    ports:
      - "127.0.0.1:3000:3000"
    env_file:
      - ./.env
    command: sh -c "npm ci && npm run build && npm run start"
    depends_on:
      - ipcraze-api

volumes:
  ipcraze_api_data:
  ipcraze_ui_data:
```

---

## 4. HTTPS Reverse Proxy (Caddy Example)

When your Control Plane is served over `https://`, your FastAPI backend must also use `https://` so browsers do not block mixed-content requests. Keep TCP port `8080` firewall-restricted or direct TCP if external scrapers connect to the Forward Proxy Gateway.

`/etc/caddy/Caddyfile`:

```caddyfile
app.yourdomain.com {
    reverse_proxy 127.0.0.1:3000
}

api.yourdomain.com {
    reverse_proxy 127.0.0.1:8000
}
```

Ensure `CORS_ORIGINS="https://app.yourdomain.com"` is configured on `ipcraze-api`.

---

## 5. Connecting Frontend, Forward Proxy Gateway & External Apps

1. Open `https://app.yourdomain.com`.
2. Go to **FastAPI Deployment → External Python FastAPI Microservice**, enter `https://api.yourdomain.com/v1`, and click **Connect**.
3. Go to **Tenants & Keys**, unlock Admin Access with your `PROXY_POOL_API_KEY`, choose **Personal** or **Team** mode, and adjust the **1–90 Day Inactivity Policy**.
4. In **Pipeline Config**, optionally configure **Telegram Bot Token + Chat ID** and/or **Discord Webhook URL** and click **Send Test Notification** to verify low-pool alerting.
5. Click **Run** in the top header to scrape and validate your initial proxy pool (or import private upstream credentials `http://user:pass@host:port`, `socks4://...`, `socks5://...`).
6. Use IPcraze via **REST API** or the **Drop-in HTTP/HTTPS Forward Proxy Gateway (`:8080`)**:
   - **Drop-in Proxy URL (rotating):** `curl -x "http://ipcraze:<YOUR_KEY>@your-host:8080" https://api.ipify.org?format=json`
   - **Drop-in Proxy URL (sticky exit IP):** `curl -x "http://session-checkout1:<YOUR_KEY>@your-host:8080" https://api.ipify.org?format=json`
   - `POST https://api.yourdomain.com/v1/proxies/lease` (supports `protocols`, `anonymity`, `country`, `session_id`)
   - `POST https://api.yourdomain.com/v1/proxies/evict` (quarantine dead/blocked proxies & trigger replenishment)
   - `POST https://api.yourdomain.com/v1/relay` (single-call rotating failover with optional `session_id`)
   - `GET https://api.yourdomain.com/metrics` (Prometheus scrape endpoint; or `/api/v1/metrics` on Next.js)

### Client Environment Variables for External Apps

In any external app's **server-side** environment (never in browser/public `NEXT_PUBLIC_*` vars), set:

```dotenv
# Render / Next.js all-in-one backend uses /api/v1; standalone FastAPI uses /v1
IPCRAZE_API_BASE="https://<your-render-service>.onrender.com/api/v1"
IPCRAZE_API_KEY="ipc_your_scoped_app_key"
```

Authenticate every request with `Authorization: Bearer $IPCRAZE_API_KEY`. On HTTP `429`, respect the `Retry-After` response header; on upstream blocks when using raw leased proxies, call `POST $IPCRAZE_API_BASE/proxies/evict` with `{ "proxy_id": "<id>", "reason": "blocked" }` before leasing the next proxy.

