<p align="center">
  <a href="https://ipcraze.pages.dev">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="public/ipcraze-logo-dark.png" />
      <source media="(prefers-color-scheme: light)" srcset="public/ipcraze-logo.png" />
      <img alt="IPcraze — High-Concurrency Rotating Proxy Pool" src="public/ipcraze-logo.png" width="280" />
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/ipcraze"><img src="https://img.shields.io/npm/v/ipcraze.svg" alt="npm version" /></a>
  <a href="https://pypi.org/project/ipcraze/"><img src="https://img.shields.io/pypi/v/ipcraze.svg" alt="PyPI version" /></a>
  <a href="https://pypi.org/project/ipcraze/"><img src="https://img.shields.io/pypi/pyversions/ipcraze.svg" alt="Python versions" /></a>
  <a href="https://github.com/mikaelkraft/ipcraze/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-orange.svg" alt="License: MIT" /></a>
</p>

# IPcraze

Self-hosted, high-concurrency rotating proxy pool microservice and web control plane by **[Mikael Kraft](https://x.com/mikaelkraft)** (`github.com/mikaelkraft/ipcraze` · [Live Control Plane](https://ipcraze.pages.dev) · [API Docs](https://ipcraze.pages.dev/docs) · [npm](https://www.npmjs.com/package/ipcraze) · [PyPI](https://pypi.org/project/ipcraze/)).

IPcraze aggregates public or private upstream proxies (`http`, `https`, `socks4`, `socks5`), validates connectivity, exit IP, and anonymity concurrently against an echo endpoint, serves latency-weighted leases and single-call failovers, exposes a drop-in HTTP/HTTPS `CONNECT` forward proxy port (`:8080`), persists state across restarts, and ships with a Next.js management dashboard.

---

## Key Capabilities

- **Dual Runtime Architecture**
  - **Python FastAPI Backend (`proxy_service/ipcraze`)**: High-concurrency `asyncio` + `aiohttp` + `aiohttp-socks` scraping/validation, WAL-mode SQLite persistence (`data/ipcraze.db`), background health sweeper, and drop-in HTTP/HTTPS `CONNECT` forward proxy gateway (`:8080`).
  - **Next.js Control Plane (`app/`, `components/`, `lib/`)**: Full management UI plus a built-in Node.js runtime engine (`/api/v1/*`) with automatic **Neon PostgreSQL** persistence (`DATABASE_URL`, with `.data/ipcraze-state.json` local fallback) and split Cloudflare Pages (`pages.dev`) + Render hosting support.
- **Security, Multi-Tenancy & Optional Paid Team Mode**
  - **Personal & Team Modes**: Master `PROXY_POOL_API_KEY` (plus optional shorter `ADMIN_LOGIN` in `user:pw` format) admin lock + optional self-service `User ID + Passcode` tenant key minting/rotation (`ipc_...`) with automatic 1–90 day zero-response inactivity cleanup.
  - **Toggleable Paid Team Mode (`CHARGE_FOR_TEAM_MODE=false` by default)**: Self-hosters and forkers start completely free. Hosted operators can flip `CHARGE_FOR_TEAM_MODE=true` (via `.env` or Admin UI), set monthly/yearly prices (e.g. `$2/mo`, `$20/yr`), enable any combination of **Stripe**, **PayPal (Orders v2)**, and **Flutterwave (v3 Standard Hosted Checkout)**, and automatically enforce a **3-day renewal grace period** before pausing expired keys.
  - **Neon PostgreSQL + CSV Ledger & Recovery**: Every key issuance, renewal, rotation, or eviction syncs automatically to Neon PostgreSQL (`DATABASE_URL`) and updates a formula-safe CSV ledger (`ipcraze-users.csv`, `0600` permissions) with AES-256-GCM encrypted passcode vaults (never plaintext passcodes). Admins can export/import CSV backups and dispatch one-time `ipr_...` recovery tokens or forgotten-passcode reinstatements via Resend API (`RESEND_API_KEY`) or manual outbox copy.
  - **SSRF Defense**: Async DNS resolution + IP/CIDR blocklists block private, loopback, link-local, CGNAT, and cloud metadata destinations.
  - **Per-Tenant Rate Limiting**: Bounded LRU sliding-window RPM limits returning `HTTP 429` + `Retry-After`.
- **Proxy Routing & Observability**
  - Sticky exit sessions (`session_id` / `session-<id>:<key>`), 3s cooldown fairness, `user:pass@host:port` credential masking, anonymity classification (`elite`, `anonymous`, `transparent`), country tags, Prometheus `/metrics` (`ipcraze_*`), and Telegram/Discord low-pool alerts.

---

## Install the JS / TypeScript SDK (`npm install ipcraze`)

**IPcraze** is published on [npm](https://www.npmjs.com/package/ipcraze) as a zero-dependency TypeScript/JavaScript client SDK and CLI (`sdk/js/`, dual ESM + CommonJS + `.d.ts` types) for Node.js 18+, Next.js, Cloudflare Workers, Bun, and Deno:

```bash
# Install from npm
npm install ipcraze
# pnpm add ipcraze
# yarn add ipcraze

# Or run CLI commands directly via npx (no install required)
npx ipcraze health
npx ipcraze pool
npx ipcraze relay https://httpbin.org/ip --retry-on 403,429,503 --raw
npx ipcraze lease --protocol socks5,https --https --country US
```

```ts
import { createIPcrazeClient } from "ipcraze";

// Auto-reads IPCRAZE_API_BASE & IPCRAZE_API_KEY from process.env
const ipcraze = createIPcrazeClient();

// 1. Single-call rotating HTTPS JSON relay (auto-decodes chunked/gzip + 429/503 backoff)
const { data, relay } = await ipcraze.relayJson<{ origin: string }>(
  "https://httpbin.org/ip",
  { retry_on_status: [403, 429, 502, 503], country: "US" }
);
console.log(data.origin, relay.proxy_url);

// 2. Sticky exit-IP sessions
const session = ipcraze.withStickySession("worker-42");
await session.relayJson("https://httpbin.org/headers");

// 3. Lease & evict directly
const leased = await ipcraze.lease({ prefer_https: true });
await ipcraze.evict(leased.proxy_id, "target_waf_403");

// 4. Manage revocable app keys
const created = await ipcraze.keys.create("Worker Service");
await ipcraze.keys.revoke(created.key.id);
```

---

## Install as a Python Package (`pip install ipcraze`)

**IPcraze** is published on [PyPI](https://pypi.org/project/ipcraze/) (Python 3.10–3.14):

```bash
# Install from PyPI
pip install ipcraze

# Upgrade to the latest release
pip install --upgrade ipcraze

# Install with optional dev/test extras
pip install "ipcraze[dev]"

# Or install globally as an isolated CLI tool (uv / pipx)
uv tool install ipcraze
# pipx install ipcraze

# Or install latest development main directly from GitHub
pip install "git+https://github.com/mikaelkraft/ipcraze.git"

# Or editable install from a local clone
pip install -e ".[dev]"
```

### Run via CLI

```bash
# Start REST API (:8000) + Forward Proxy Gateway (:8080)
ipcraze --host 0.0.0.0 --port 8000

# Or load a specific .env file
ipcraze serve --host 127.0.0.1 --port 8000 --env-file ./proxy_service/.env

# Module invocation also works
python -m ipcraze --port 8000
```

> Always run **1 worker** (`ipcraze` enforces `workers=1`) so rotation cursors, sticky session bindings, and per-tenant rate buckets stay unified in process memory while SQLite persists pool state.

### Embed in Python

```python
from ipcraze import ProxyPoolManager, Settings, app

cfg = Settings(proxy_pool_api_key="ipc_admin_replace_with_secret", tenant_mode="team")
manager = ProxyPoolManager(cfg)
```

---

## Connecting External Apps (Client Environment & API Contract)

Any external backend, worker, or scraper can plug into a hosted IPcraze instance using **2 server-side environment variables** (never expose `IPCRAZE_API_KEY` in client/browser bundles):

```dotenv
# Point to your Render / Next.js backend (/api/v1) or standalone FastAPI backend (/v1)
# Accepts both ipa_... (Admin App Keys) and ipc_... (Tenant Keys)
IPCRAZE_API_BASE="https://<your-ipcraze-backend>.onrender.com/api/v1"
IPCRAZE_API_KEY="ipa_or_ipc_your_issued_api_key"
```

### Core Endpoints (`Authorization: Bearer $IPCRAZE_API_KEY`)

| Method & Path | Purpose | Key Request Fields |
|---|---|---|
| `POST /relay` | Single-call rotating failover HTTP/HTTPS request (auto-decodes chunked & gzip/deflate/br, prefers `socks5`/`https` for `https://`, auto-evicts dead proxies & retries) | `target_url`, `method` (`GET`/`POST`/`HEAD`), `headers`, `body`, `max_attempts` (1–5), `timeout_sec` (1–15), `protocols`, `anonymity`, `country`, `session_id`, `include_body`, `max_body_bytes` (up to `131072`), `retry_on_status` (e.g. `[403, 429, 502, 503]`) |
| `POST /proxies/lease` | Lease a latency-weighted proxy URL (`http`/`https`/`socks4`/`socks5`) | `protocols`, `prefer_https`, `anonymity`, `country`, `session_id` |
| `POST /proxies/evict` | Immediately quarantine a blocked/dead proxy and trigger replenishment | `proxy_id`, `reason` |
| `GET /pool` | Verify key auth (`viewer.authenticated`) and inspect pool health (`metrics.healthy_count`) | — |
| `GET / POST /keys` | List or mint labeled revocable app keys (up to 5 active keys per user account; unlimited for Admin) | `label` |
| `DELETE /keys/:keyId` | Immediately revoke a single app key without affecting other active keys on the account | `keyId` path param |

### Drop-in TypeScript / Next.js Server Helper

```ts
const IPCRAZE_API_BASE = process.env.IPCRAZE_API_BASE!.replace(/\/+$/, "");
const IPCRAZE_API_KEY = process.env.IPCRAZE_API_KEY!;

export async function relayViaIPcraze(targetUrl: string, sessionId?: string) {
  const res = await fetch(`${IPCRAZE_API_BASE}/relay`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${IPCRAZE_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      target_url: targetUrl,
      method: "GET",
      max_attempts: 3,
      include_body: true,
      retry_on_status: [403, 429, 502, 503],
      session_id: sessionId,
    }),
  });
  if (!res.ok) throw new Error(`IPcraze HTTP ${res.status}: ${await res.text()}`);
  return res.json(); // { status_code, proxy_id, latency_ms, attempts, headers, body_preview, body, body_truncated }
}
```

### Drop-in Python Client Helper

```python
import os, requests

IPCRAZE_API_BASE = os.environ["IPCRAZE_API_BASE"].rstrip("/")
IPCRAZE_API_KEY = os.environ["IPCRAZE_API_KEY"]
HEADERS = {"Authorization": f"Bearer {IPCRAZE_API_KEY}"}

resp = requests.post(
    f"{IPCRAZE_API_BASE}/relay",
    headers=HEADERS,
    json={
        "target_url": "https://api.ipify.org?format=json",
        "max_attempts": 3,
        "include_body": True,
        "retry_on_status": [403, 429, 502, 503],
    },
    timeout=20,
)
resp.raise_for_status()
print(resp.json())
```

---

## Guide for Forkers

Forking **[`mikaelkraft/ipcraze`](https://github.com/mikaelkraft/ipcraze)** to run or customize your own instance? Follow these steps:

### 1. Fork & Clone

```bash
git clone https://github.com/<your-username>/ipcraze.git
cd ipcraze
```

### 2. Repository Layout

```text
.
├── pyproject.toml           # Root PEP 621 pip package definition (`ipcraze`)
├── app/                     # Next.js App Router pages & /api/v1/* Node runtime routes
├── components/              # React Control Plane UI components
├── lib/                     # Node.js ProxyPoolEngine & shared TypeScript types
├── public/                  # Downloadable brand assets (ipcraze-logo*.svg/.png, favicon.ico, og-image.png)
├── proxy_service/
│   ├── pyproject.toml       # Standalone FastAPI package definition (`ipcraze` on PyPI)
│   ├── ipcraze/             # Python FastAPI app, pool engine, gateway, SQLite store, alerts
│   ├── tests/               # pytest async unit tests
│   └── Dockerfile           # Single-worker container exposing :8000 (API) and :8080 (Proxy)
├── sdk/js/
│   ├── package.json         # Zero-dependency TypeScript/JS SDK & CLI (`ipcraze` on npm)
│   ├── src/                 # Dual ESM/CJS client, typed errors, and `npx ipcraze` CLI
│   └── tests/               # Node built-in test runner suite
├── .env.example             # Root Next.js environment template
└── proxy_service/.env.example
```

### 3. Configure Your Own Environment Files

Never reuse secrets from another deployment. Copy the example templates and generate a fresh `PROXY_POOL_API_KEY`:

```bash
cp .env.example .env
cp proxy_service/.env.example proxy_service/.env
```

Generate a strong key:

```bash
python3 -c 'import secrets; print("ipc_admin_" + secrets.token_hex(24))'
```

Set identical `PROXY_POOL_API_KEY` values in both `.env` and `proxy_service/.env` if connecting the Next.js frontend to the standalone Python backend. Key settings to review in your fork:

- `TENANT_MODE`: `"personal"` (master key only) or `"team"` (allow users to mint `ipc_...` keys).
- `CHARGE_FOR_TEAM_MODE`: `"false"` by default so forkers and `pip install ipcraze` self-hosters run free; set `"true"` to require monthly/yearly checkout on your hosted server.
- `TEAM_PRICE_MONTHLY` / `TEAM_PRICE_YEARLY` / `TEAM_CURRENCY` / `PLAN_GRACE_DAYS`: Subscription pricing (default `$2.00/mo`, `$20.00/yr`, `USD`, `3`-day renewal grace period before auto-pause).
- `PAYMENT_PROVIDERS`: Comma-separated list of enabled gateways (`stripe,paypal,flutterwave`) — configure only the provider keys you want (`STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET`, `PAYPAL_CLIENT_ID`/`PAYPAL_CLIENT_SECRET`, `FLUTTERWAVE_SECRET_KEY` for Flutterwave v3 Standard Hosted Checkout).
- `USERS_CSV_PATH` & `PASSCODE_VAULT_SECRET`: Local zero-database user CSV ledger path (default `.data/ipcraze-users.csv` / `data/ipcraze-users.csv`) and 32+ char vault secret used to encrypt passcodes before writing to CSV.
- `INACTIVE_TTL_DAYS` / `AUTO_EVICT_INACTIVE`: Auto-prune unused zero-response tenant keys (1–90 days).
- `CORS_ORIGINS`: Set to your deployed frontend origin (e.g. `https://app.yourdomain.com`).
- `STATE_DB_PATH` / `STATE_FILE_PATH`: SQLite path (`data/ipcraze.db`) or Node JSON path (`.data/ipcraze-state.json`).
- `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` and/or `DISCORD_WEBHOOK_URL`: Optional low-pool alert channels.

### 4. Run Locally for Development

**Terminal 1 — Python FastAPI Microservice (`:8000` API + `:8080` Forward Proxy):**

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
pytest -v
ipcraze --host 127.0.0.1 --port 8000 --reload
```

**Terminal 2 — Next.js Control Plane (`:3000`):**

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. By default the UI talks to its built-in `/api/v1/*` routes; to drive the Python backend instead, open **API Docs** (`/docs`) and configure the Custom Backend URL override to `http://127.0.0.1:8000/v1`.

### 5. Verification Before Pushing to Your Fork

```bash
# Frontend typecheck, build & ESLint
npm run lint
npm run build

# JS / TypeScript SDK build & test suite
(cd sdk/js && npm run build && npm test)

# Backend async test suite
pytest -v
```

### 6. Docker Build (Backend)

```bash
docker build -t ipcraze-fastapi ./proxy_service
docker run -d \
  --name ipcraze-api \
  -p 8000:8000 -p 8080:8080 \
  -v ipcraze_data:/app/data \
  --env-file ./proxy_service/.env \
  ipcraze-fastapi
```

### Publish a New Release to npm

```bash
cd sdk/js
# Bump version in package.json, then build, test, and publish:
npm run build && npm test
npm publish --access public
```

### Publish a New Release to PyPI

```bash
cd proxy_service
rm -rf dist build *.egg-info
python3 -m build

# Upload via uv (recommended)
uv publish --token "$PYPI_API_TOKEN" dist/*

# Or via twine
# twine check dist/* && twine upload dist/*
```

---

## Frameworks & Tech Stack

- **Frontend**: Next.js 16 (App Router), React 19, TypeScript 5, Tailwind CSS v4, Phosphor Icons (`@phosphor-icons/react`), ESLint 9.
- **JS / TypeScript SDK (`sdk/js/`)**: Published on [npm (`ipcraze`)](https://www.npmjs.com/package/ipcraze) — zero runtime dependencies, dual ESM + CommonJS + `.d.ts` declarations, native `fetch`, and built-in CLI (`npx ipcraze`).
- **Backend (`proxy_service/`)**: Published on [PyPI (`ipcraze`)](https://pypi.org/project/ipcraze/) — Python 3.14 (compatible with 3.10+), FastAPI, Uvicorn, Pydantic v2 & Pydantic Settings, `aiohttp`, `aiohttp-socks`, `asyncio`, SQLite (stdlib `sqlite3` WAL mode), `pytest` + `pytest-asyncio` + `httpx`.
- **Built-in Node.js Runtime (`lib/proxy-pool-engine.ts`)**: Native `node:net`, `node:tls`, `node:zlib`, `node:dns/promises`, `node:crypto`, `node:fs`, and Neon PostgreSQL (`@neondatabase/serverless`).

---

## License & Attribution

Copyright (c) 2026 **Mikael Kraft** ([`https://x.com/mikaelkraft`](https://x.com/mikaelkraft) · [`https://github.com/mikaelkraft/ipcraze`](https://github.com/mikaelkraft/ipcraze)).

Released under the [MIT License](https://github.com/mikaelkraft/ipcraze/blob/main/LICENSE). Any fork, redistribution, or deployment of modified or unmodified copies must preserve the copyright notice and attribution to **Mikael Kraft (`https://x.com/mikaelkraft`)**.
