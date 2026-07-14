# Network Inspector

A cross-platform desktop app (Electron) for reviewing any website's network
surface. Point it at a URL, browse the site by hand in a real Chrome window it
launches, and it records every request / response / WebSocket frame — building a
live, de-duplicated API map and dumping redacted JSON bodies to disk.

## Develop

```bash
npm install          # also downloads Playwright's Chromium (postinstall)
npm run dev          # launch the app with hot reload
npm run typecheck    # tsc for main/preload and renderer
npm test             # fast unit tests (redaction + endpoints)
npm run test:integration  # headless end-to-end capture test (launches a browser)
npm run build        # production build → out/
npm run package      # build a macOS .dmg (electron-builder)
```

## Where data lives

Captures are stored locally under the app data dir:

```
<userData>/network-inspector/projects/<slug>/
  project.json
  runs/monitor-<timestamp>/
    requests.ndjson        # one line per request/response/failure
    websockets.ndjson      # WS open/close + frames
    endpoints.json         # de-duplicated endpoint map
    bodies/resp-NNNN.json  # redacted JSON response bodies
    run.json               # run metadata
    .scrubbed              # present if retro-scrubbed
```

## Security

Redaction is **on by default**. Passwords, tokens, `Authorization`/Bearer
headers, session/auth cookies, API keys and OTP/PIN/CVV fields are fully masked;
emails become `j****@domain`; long digit runs are masked. A secret value seen
once is scrubbed everywhere it re-appears. Turning redaction off requires an
explicit confirmation. All data is local — never synced or transmitted.
