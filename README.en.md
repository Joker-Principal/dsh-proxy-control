# dsh-proxy-control

Route DeepSeek Harness's outbound requests through your own proxy. Pick one of three sources; changes take effect immediately, no restart.

English ｜ [中文](README.md)

## Features

- **Three sources**: built-in (the DSH launch environment) / system (the Windows proxy settings) / manual — pick one.
- **Effective immediately**: switching the source, changing the address or the direct list applies to the next request.
- **Honest reporting**: shows how traffic will *actually* be routed right now and which policy layer is in effect, not "what the plugin installed".
- **Self-test** goes through the real call path; direct is a valid result too.
- **Splitting** is expressed with the direct list.

## Install

Requires the DSH 0.2 series and Node.js 22+.

```sh
dsh plugin --profile desktop add "/absolute/path/dsh-proxy-control"
```

Or use **Settings → Plugins → Add plugin** and pick the directory. **Restart once** after installing (the profile's bundle list is read at launch only); after that every proxy change is live.

CI runs the test suite against **DSH 0.2.0-rc.2 / 0.2.1-rc.3 / 0.2.1-rc.4**; adding a version is one line.

## Usage

The panel lives under **Settings → Proxy**. Pick one of the three sources — each row's `?` explains what it reads and when to pick it, and the panel shows which one is in effect, so it is not repeated here.

- Hand-typed fields **save on blur**, or on Enter; there is no save button.
- The three icon buttons (re-read / detect again / test) are described in their hover tips.
- **Test** goes through the Harness's own call path (global `fetch`), so it answers "what will happen once this configuration is in effect".

## DSH's network requests

The plugin drives undici's **global dispatcher**, so what it covers is exactly the traffic that goes through the global `fetch`. Anything that creates its own `Agent`, uses WebSocket, or lives in another process is out of reach. The table below was checked against the source of `dsh-v0.2.1-rc.3`:

| Traffic | How it is actually sent | Through the proxy |
|---|---|---|
| LLM chat | global `fetch` | ✅ |
| Web search | global `fetch` | ✅ |
| `web_fetch` | uses the dispatcher the policy hands back when the route says "proxy"; builds its own Agent when the route says "direct" | ✅ (when proxied) |
| Account and quota | global `fetch` | ✅ |
| Speech to text (experimental) | global `fetch` | ✅ |
| Subprocesses (bash / pwsh / git / pnpm / curl…) | inherit `HTTP(S)_PROXY` and `NODE_USE_ENV_PROXY=1` | ✅ |
| Telemetry (OTEL) | `node:https` with its own Agent | ❌ bypasses the global dispatcher |
| Web UI, GitHub webhook | inbound | n/a |
| HMR and browser connection | WebSocket | ❌ not proxied upstream |
| Electron itself (auto-update, sign-in) | another process | ❌ |

## Known limitations

- **SOCKS proxies**: DSH itself only accepts `http://` / `https://` proxy addresses, so a `socks5://` address has no effect — those requests connect directly instead of through the proxy. Use the HTTP port your proxy app also offers (the mixed port usually is HTTP).
- **The system proxy** is desktop only (disabled on the web build) and is read only while it is selected; after changing the system settings, click "Detect again". PAC is not parsed.
- **The system bypass list is ignored wholesale**: wildcard forms like `127.*`, `<local>` are not supported by this Harness's matcher; loopback addresses are forced direct anyway.
- **The direct list does not support CIDR** (`10.0.0.0/8` and the like are dropped, with a notice).
- **No per-category switches**: LLM chat and web search hit the same URL and cannot be told apart at the transport layer; finer rules are left to the proxy app.
- **Custom CA**: a proxy doing TLS interception requires `NODE_EXTRA_CA_CERTS` set before launch.
- The settings routes accept loopback requests only, and validate `Host` and the request body shape.
- Subprocesses follow the policy; but when `.env` also configures a proxy, subprocesses follow the `.env` value.

## Troubleshooting

The authority on "what is in effect" is the "effective proxy" line in the panel. To see what subprocesses receive:

```powershell
$env:HTTPS_PROXY; $env:NODE_USE_ENV_PROXY
```

## License

[MIT](LICENSE)
