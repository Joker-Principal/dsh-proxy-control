# dsh-proxy-control

Route DeepSeek Harness's outbound requests through your own proxy. Pick one of three sources; changes take effect immediately, no restart.

English ｜ [中文](README.md)

## Features

- **Three sources**: built-in (the DSH launch environment) / system (the Windows proxy settings) / manual — pick one.
- **Effective immediately**: switching the source, changing the address or the direct list applies to the next request.
- **Honest reporting**: shows how traffic will *actually* be routed right now and which layer's setting is in effect, not "what this plugin installed".
- **Self-test** goes through the real call path; direct is a valid result too.
- **Splitting** is expressed with the direct list.

## Install

Requires the DSH 0.2 series and Node.js 22+.

```sh
dsh plugin --profile desktop add "/absolute/path/dsh-proxy-control"
```

Or use **Settings → Plugins → Add plugin** and pick the directory. **Restart once** after installing (the profile's bundle list is read at launch only); after that every proxy change is live.

## Usage

The panel lives under **Settings → Proxy**. Pick one of the three sources — each row's `?` explains what it reads and when to pick it, and the panel shows which one is in effect, so it is not repeated here.

- Hand-typed fields **save on blur**, or on Enter; there is no save button.
- **Test** goes through DSH's own call path (global `fetch`), so it answers "what will happen once this configuration is in effect".

### Effect on other plugins

The proxy is **process-wide**: the DSH host has a single global dispatcher, and that is what this plugin changes. So:

- **Other host plugins**: they send requests through the global `fetch`, so this plugin's setting applies to them **as well** — you cannot configure a proxy for one plugin only.
- **Plugins with their own dispatcher / Agent**: they bypass the global dispatcher and are unaffected.
- **Client-side (in-browser) plugins**: their requests go through the browser, not through this host setting.
- **Subprocesses spawned by plugins**: they inherit the published environment variables and follow along.

That is also why this plugin can express "how DSH as a whole goes out" but not "how one plugin goes out".

## DSH's network requests

This plugin changes the **global dispatcher** of undici, the HTTP client bundled with DSH's Node — every `fetch` in the process goes through it. So what it covers is exactly the traffic that goes through the global `fetch`. Anything that creates its own `Agent`, uses WebSocket, or lives in another process is out of reach. The table below was checked against the DSH source of `dsh-v0.2.1-rc.3`:

| Traffic | How it is actually sent | Through the proxy |
|---|---|---|
| LLM chat | global `fetch` | ✅ |
| Web search | global `fetch` | ✅ |
| `web_fetch` | uses the dispatcher DSH hands back when the route says "proxy"; builds its own Agent when the route says "direct" | ✅ (when proxied) |
| Account and quota | global `fetch` | ✅ |
| Speech to text (experimental) | global `fetch` | ✅ |
| Subprocesses (bash / pwsh / git / pnpm / curl…) | inherit `HTTP(S)_PROXY` and `NODE_USE_ENV_PROXY=1` | ✅ |
| Telemetry (OTEL) | `node:https` with its own Agent | ❌ bypasses the global dispatcher |
| Web UI, GitHub webhook | inbound | n/a |
| HMR and browser connection | WebSocket | ❌ DSH does not proxy it |
| Electron itself (auto-update, sign-in) | another process | ❌ |

`web_fetch` is the one row that may either use the proxy or build its own connection:

Looking something up in a conversation usually takes two steps. **Search** goes to DeepSeek's servers (`web_search`) and comes back with titles, snippets and URLs — not page content. **Fetching** is what the model does with the chosen URL (`web_fetch`), and it runs **on this machine** and brings back the content. Only the second step is affected by the proxy:

- **DSH decides how the fetch goes**: when the route says "proxy", the request goes to the proxy and **the proxy also resolves the hostname**; when it says "direct", DSH resolves DNS itself and pins the resolved address to that one connection (so the answer cannot be swapped mid-connection).
- **http/https only, and redirects are followed same-origin only**, up to 5 hops. A redirect to another host (short links, sign-in jumps) is not followed automatically — the result comes back so the model can decide whether to fetch the new URL, and that fetch is routed again.
- **The model receives Markdown**, not raw HTML; an over-long page is truncated and flagged.
- **The User-Agent is `deepseek-harness/0.0.1`**, explicitly not a browser disguise, so some sites answer 403 or a captcha — that has nothing to do with the proxy and another proxy will not change it.
- The default **timeout is 30 seconds**; a timeout or a refusal comes back with the failure reason.

## Known limitations

- **SOCKS proxies**: DSH itself only accepts `http://` / `https://` proxy addresses, so a `socks5://` address has no effect — those requests connect directly instead of through the proxy. That is why this plugin does not offer SOCKS either; use the HTTP port your proxy app provides (the mixed port usually is HTTP).
- **The system proxy is desktop only**: it reads the Windows settings of the machine **running DSH**; the web build may be reading another machine's, and it invites the assumption that it means the browser's, so this plugin disables it there.
- **The system proxy needs a manual refresh**: it is read only while selected; after changing the system settings, click "Detect again".
- **PAC is not parsed**: DSH routes by address only and has no PAC capability; a PAC script in the system settings is treated as a direct connection.
- **The system bypass list is ignored wholesale**: DSH's direct matcher compares hostname suffixes only and does not support wildcard forms like `127.*`, `<local>`; loopback addresses are forced direct anyway.
- **The direct list does not support CIDR**: same reason — DSH's matcher has no notion of network ranges.
- **No per-category switches**: DSH sends LLM chat and web search to the same URL, so they cannot be told apart at the transport layer; finer rules are left to the proxy app.
- **Custom CA is up to you**: a proxy doing TLS interception needs `NODE_EXTRA_CA_CERTS`, which is a Node mechanism; this plugin does not set it.
- **The settings routes accept loopback requests only**: that is a safety boundary this plugin adds (it also validates `Host` and the request body shape).
- **A proxy in `.env` wins**: DSH passes the user's own environment values to subprocesses verbatim, so subprocesses follow `.env` and diverge from this plugin's setting; the panel and the logs point that out.

## Troubleshooting

The authority on "what is in effect" is the "effective proxy" line in the panel. To see what subprocesses receive:

```powershell
$env:HTTPS_PROXY; $env:NODE_USE_ENV_PROXY
```

## License

[MIT](LICENSE)
