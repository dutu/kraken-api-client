# Development

Requires Node.js 22.13.0 or later and npm. No build step is required.

Install dependencies and run the offline unit tests from the repository root:

```sh
npm ci
npm test
```

Tests use the native Node.js test runner and `node:assert/strict`.

## Integration tests

Integration tests require internet access and connect directly to Kraken Spot. **All live tests are read-only:** no orders are placed, modified or cancelled, and no transfers or withdrawals are performed.

### Test commands

| Suite | Command |
| --- | --- |
| Public REST and WebSocket | `npm run test:integration:public` |
| Authenticated REST and WebSocket | `npm run test:integration:authenticated` |
| All Spot suites | `npm run test:integration:spot` |

The public suite verifies market data, WebSocket subscription and connection closure. The authenticated suite verifies private REST queries, WebSocket authentication and private channel subscription.

`npm test` runs only offline unit tests. Running `node --test` directly discovers live suites as well.

### Credentials

Public tests require no credentials. Authenticated tests read `KRAKEN_API_KEY` and `KRAKEN_API_SECRET` from the environment. Both must be non-empty when either is set.

In Bash, enter the credentials interactively to keep them out of shell history:

```sh
read -r -p 'API key: ' KRAKEN_API_KEY
read -r -s -p 'API secret: ' KRAKEN_API_SECRET
printf '\n'
export KRAKEN_API_KEY KRAKEN_API_SECRET
```

Run the authenticated command from the table in the same shell. Grant the API key only the read permissions required by the suite.

## Continuous integration

GitHub Actions runs:

- Offline unit tests on Node.js 22, 24 and 26.
- A packed-installation smoke test on Node.js 22, verifying installation, ESM named/default imports and native CommonJS interoperability.

Live exchange integration tests are excluded from CI because they require account credentials and must not depend on exchange availability.
