# AGENTS.md

## Project constraints

- Support Node.js 22.13.0 or later.
- Use native ES modules only. Do not add transpilation, bundling or a CommonJS build.
- Keep REST, WebSocket and shared transport code separate by responsibility.
- Remain a lightweight, stateless API client. Do not add application-level order-book or market-data management.
- Preserve Kraken response shapes.
- Keep SOCKS proxy routing all-or-nothing: configured traffic must never fall back to a direct connection.
- Keep logging opt-in through `debug`. Never emit credentials, authentication tokens, signatures, request bodies, response bodies or proxy credentials.
- Do not add compatibility layers for v0.x APIs.

## Engineering

- Prefer the simplest reliable implementation and the existing native Node.js APIs.
- Add dependencies only when they provide material value.
- Keep changes focused and update user documentation with public behavior.
- Keep live integration tests read-only and exclude them from offline CI.
- Do not publish, tag or create commits unless explicitly requested.

## Verification

Use the disposable VM for dependency installation, tests and builds:

```sh
npm ci
npm test
```

`npm test` must run only offline unit tests using `node:test` and `node:assert/strict`.
