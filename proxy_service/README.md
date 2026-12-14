# IPcraze

Self-hosted, high-concurrency rotating proxy pool microservice and drop-in HTTP/HTTPS `CONNECT` forward proxy gateway by **[Mikael Kraft](https://x.com/mikaelkraft)**.

- **Homepage & Source:** [github.com/mikaelkraft/ipcraze](https://github.com/mikaelkraft/ipcraze)
- **Self-Hosting Guide:** [HOSTING.md](https://github.com/mikaelkraft/ipcraze/blob/main/HOSTING.md)
- **License:** [MIT](https://github.com/mikaelkraft/ipcraze/blob/main/LICENSE)

## Installation

```bash
pip install ipcraze
```

With dev/test dependencies:

```bash
pip install "ipcraze[dev]"
```

## Quick Start

```bash
# Start REST API (:8000) + Forward Proxy Gateway (:8080)
PROXY_POOL_API_KEY="ipc_admin_change_me" ipcraze --host 0.0.0.0 --port 8000

# Optional shorter admin login (user:pw)
ADMIN_LOGIN="admin:YourShortPw" ipcraze --host 0.0.0.0 --port 8000

# Module invocation
python -m ipcraze --port 8000
```

### Embed in Python

```python
from ipcraze import ProxyPoolManager, Settings, app

cfg = Settings(
    proxy_pool_api_key="ipc_admin_change_me",
    admin_login="admin:YourShortPw",
    tenant_mode="team",
)
manager = ProxyPoolManager(cfg)
```

### Drop-in Forward Proxy Gateway (`:8080`)

```bash
# Rotating exit IP per request
curl -x "http://ipcraze:<YOUR_KEY>@127.0.0.1:8080" https://api.ipify.org?format=json

# Sticky exit IP bound to session "checkout1"
curl -x "http://session-checkout1:<YOUR_KEY>@127.0.0.1:8080" https://api.ipify.org?format=json
```
