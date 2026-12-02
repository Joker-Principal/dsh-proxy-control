# dsh-proxy-control

Route DeepSeek Harness's outbound requests through your own proxy. Pick one of three sources; changes take effect immediately, no restart.

English ｜ [中文](README.md)

## Features

- **Three sources**: built-in (the DSH launch environment) / system (the operating system proxy) / manual — pick one.
- **Effective immediately**: switching the source, changing the address or the direct list applies to the next request.
- **Honest reporting**: shows how traffic will *actually* be routed right now and which layer's setting is in effect, not "what this plugin installed".
- **Self-test** goes through the real call path; direct is a valid result too.
- **Splitting** is expressed with the direct list.

## Install

Requires the DSH 0.2 series. This plugin adds no Node requirement of its own; the CLI / web build follow DSH (0.2.3 onwards needs Node.js 24.22.3+ or 26.13.1+), and Desktop bundles its runtime.

```sh
dsh plugin --profile desktop add "/absolute/path/dsh-proxy-control"
```

Or use **Settings → Plugins → Add plugin** and pick the directory. **Restart once** after installing (the profile's bundle list is read at launch only); after that every proxy change is live.

## Usage

The panel lives under **Settings → Proxy**. Pick one of the three sources — each row's `?` explains what it reads and when to pick it, and the panel shows which one is in effect, so it is not repeated here.

![Settings panel](docs/settings.en.png)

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

This plugin changes the **global dispatcher** of undici, the HTTP client bundled with DSH's Node — every `fetch` in the process goes through it. So what it covers is exactly the traffic that goes through the global `fetch`. Anything that creates its own `Agent`, uses WebSocket, or lives in another process is out of reach. The table below was checked package by package against the installed 0.2.3-alpha.2:

| Traffic | How it is actually sent | Through the proxy |
|---|---|---|
| LLM chat | global `fetch` | ✅ |
| Web search | global `fetch`; neither provider returns page content, only titles, snippets and URLs | ✅ |
| `web_fetch` | local fetching uses the global `fetch`; with the DeepSeek Fetch API, DeepSeek's servers fetch the page | ✅ (local); in server mode only that API call is proxied |
| MCP servers over HTTP | global `fetch` (stdio MCP servers are subprocesses) | ✅ |
| Plugin market, plugin details, upstream skill downloads | global `fetch` | ✅ |
| Account and quota | global `fetch` | ✅ |
| Speech to text (experimental) | global `fetch` | ✅ |
| Translation (experimental) | global `fetch` | ✅ |
| Subprocesses (bash / pwsh / git / pnpm / gh / curl…) | inherit `HTTP(S)_PROXY` and `NODE_USE_ENV_PROXY=1` | ✅ |
| Telemetry (OTEL: product events and session logs) | `node:https` with its own Agent | ❌ bypasses the global dispatcher |
| Web UI, GitHub webhook, ACP | inbound | n/a |
| HMR, browser connection, LiveShare relay | WebSocket | ❌ DSH does not proxy it |
| Electron itself (auto-update, sign-in) | another process | ❌ |

`web_fetch` has two providers, and the proxy only matters for the first:

Looking something up in a conversation usually takes two steps. **Search** goes to DeepSeek's servers (`web_search`) and comes back with titles, snippets and URLs — never page content. **Fetching** is what the model does with the chosen URL (`web_fetch`), and it has two implementations:

- **Local fetching (the shipped default)**: DSH fetches on this machine and converts the page to Markdown through the global `fetch` — this plugin's proxy and direct list apply. http/https only; redirects are followed same-origin only, up to 5 hops; the default timeout is 30 seconds; the User-Agent is `deepseek-harness/0.0.1`, which is not a browser disguise, so some sites answer 403 or a captcha regardless of the proxy.
- **DeepSeek Fetch API**: the URL goes to DeepSeek and its servers fetch the page and return Markdown. That call still goes through the global `fetch` and is still proxied, but the target site is not visited by you; it rejects redirects instead of following them, and reports the requested URL with a 200.

Switch under **Settings → Plugins → "Web search and fetch"**, in the "Web fetch provider" dropdown. The model receives Markdown either way; an over-long page is truncated and flagged, and a timeout or refusal comes back with the failure reason.

## Known limitations

- **SOCKS proxies**: DSH itself only accepts `http://` / `https://` proxy addresses, so a `socks5://` address has no effect — those requests connect directly instead of through the proxy. That is why this plugin does not offer SOCKS either; use the HTTP port your proxy app provides (the mixed port usually is HTTP).
- **The system proxy is read per platform**: Internet Settings on Windows, `scutil --proxy` on macOS, GNOME `gsettings` on Linux (KDE and environment-only setups are not readable). It always reads the settings of the machine **running DSH**, whether the panel lives in a desktop window or a browser; an unreadable source means a direct connection.
- **The system proxy needs a manual refresh**: it is read only while selected; after changing the system settings, click "Detect again".
- **PAC is not parsed**: DSH routes by address only and has no PAC capability; a PAC script in the system settings is treated as a direct connection.
- **The system bypass list is ignored wholesale**: DSH's direct matcher compares hostname suffixes only and does not support wildcard forms like `127.*`, `<local>`; loopback addresses are forced direct anyway.
- **The direct list does not support CIDR**: same reason — DSH's matcher has no notion of network ranges.
- **No per-category switches**: DSH sends both LLM chat and web search to DeepSeek's APIs (the endpoint depends on the search provider and the model route), so they cannot be told apart at the transport layer; finer rules are left to the proxy app.
- **Custom CA is up to you**: a proxy doing TLS interception needs `NODE_EXTRA_CA_CERTS`, which is a Node mechanism; this plugin does not set it.
- **The settings routes require authentication**: since DSH 0.2.2-rc.2, `webServer` routes require authentication by default and this plugin declares no anonymous route; on top of that it validates the loopback address, `Host`, and the request body shape.
- **A proxy in `.env` wins**: DSH passes the user's own environment values to subprocesses verbatim, so subprocesses follow `.env` and diverge from this plugin's setting; the panel and the logs point that out.

## Troubleshooting

The authority on "what is in effect" is the "effective proxy" line in the panel. To see what subprocesses receive:

```powershell
$env:HTTPS_PROXY; $env:NODE_USE_ENV_PROXY
```

The plugin's four routes require authentication, so a request from the command line answers 401 — they exist for the panel only; debug from the settings page.

## License

[MIT](LICENSE)
