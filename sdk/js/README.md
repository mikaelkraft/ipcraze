# ipcraze

[![npm version](https://img.shields.io/npm/v/ipcraze.svg)](https://www.npmjs.com/package/ipcraze)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/mikaelkraft/ipcraze/blob/main/LICENSE)

Zero-dependency TypeScript / JavaScript SDK and CLI for **IPcraze** rotating proxy pools, HTTPS JSON relays, sticky exit-IP sessions, and revocable multi-app API keys.

Works anywhere standard `fetch` exists: **Node.js 18+**, **Next.js**, **Cloudflare Workers**, **Bun**, **Deno**, and modern runtimes (dual ESM + CommonJS + full `.d.ts` types).

## Install

```bash
npm install ipcraze
```

Or run one-off CLI commands without installing:

```bash
npx ipcraze health
```

## Quick Start

Set your environment variables (from any hosted or self-hosted IPcraze instance):

```bash
export IPCRAZE_API_BASE="https://ipcraze.onrender.com/api/v1"
export IPCRAZE_API_KEY="ipt_your_api_key_here"
```

### Relay an HTTPS JSON API (recommended)

```ts
import { createIPcrazeClient } from 'ipcraze';

const ipcraze = createIPcrazeClient(); // auto-reads IPCRAZE_API_BASE & IPCRAZE_API_KEY

const { data, relay } = await ipcraze.relayJson<{ origin: string }>(
  'https://httpbin.org/ip',
  {
    retry_on_status: [403, 429, 502, 503],
    max_attempts: 4,
    country: 'US',
  }
);

console.log('Exit IP:', data.origin, 'via', relay.proxy_url);
```

### Sticky Exit-IP Sessions

Pin multiple sequential requests to the same exit IP automatically:

```ts
const session = ipcraze.withStickySession('checkout-job-42');

const step1 = await session.relayJson('https://httpbin.org/ip');
const step2 = await session.relayText('https://httpbin.org/headers');
```

### Lease & Evict Proxies Directly

Use `lease()` when your own HTTP client (`undici`, `axios`, `playwright`, `got`) wants a raw `proxy_url`, and call `evict()` if the proxy gets blocked:

```ts
const leased = await ipcraze.lease({
  protocols: ['socks5', 'https'],
  prefer_https: true,
  country: 'DE',
});

console.log(leased.proxy_url); // e.g. socks5://1.2.3.4:1080

// If upstream blocks or drops this proxy:
await ipcraze.evict(leased.proxy_id, 'target_waf_403');
```

### Manage Revocable API Keys

```ts
// Mint a dedicated key for a separate app or worker
const created = await ipcraze.keys.create('Analytics Worker');
console.log('Store securely:', created.api_key);

// List all keys on your account
const { keys, active_count } = await ipcraze.keys.list();

// Revoke a compromised or retired key
await ipcraze.keys.revoke(created.key.id);
```

### Automatic Rate-Limit Backoff & Typed Errors

The SDK automatically honors `HTTP 429 Retry-After` and transient `503` pool replenishment responses (configurable via `maxRateLimitRetries`, default `2`). Non-2xx responses throw a typed `IPcrazeError`:

```ts
import { IPcrazeError } from 'ipcraze';

try {
  await ipcraze.relayJson('https://api.example.com/v1/items');
} catch (err) {
  if (err instanceof IPcrazeError) {
    console.error(err.status, err.endpoint, err.detail, err.retryAfterSec);
  }
}
```

## CLI Usage

```bash
# Check backend health
npx ipcraze health

# Inspect live pool stats
npx ipcraze pool

# Relay an HTTPS request and print only the decoded body
npx ipcraze relay https://httpbin.org/ip --retry-on 403,429,503 --raw

# Lease an HTTPS-capable proxy
npx ipcraze lease --protocol socks5,https --https --country US

# Manage revocable API keys
npx ipcraze keys list
npx ipcraze keys create "Scraper Worker"
npx ipcraze keys revoke <key_id>
```

## Links

- **Control Plane & Live Docs:** https://ipcraze.pages.dev/docs
- **GitHub Repository:** https://github.com/mikaelkraft/ipcraze
- **Python Self-Hosted Microservice (PyPI):** https://pypi.org/project/ipcraze/

## License

MIT © [Mikael Kraft](https://x.com/mikaelkraft)
