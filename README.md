# kraken-api-client

[![Tests](https://github.com/dutu/kraken-api-client/actions/workflows/nodejs-ci.yml/badge.svg)](https://github.com/dutu/kraken-api-client/actions/workflows/nodejs-ci.yml)

**kraken-api-client** is a lightweight, stateless Node.js wrapper for the Kraken Spot REST and WebSocket v2 APIs. It provides direct REST methods, reconnecting public and authenticated WebSocket factories and optional SOCKS proxy routing. Applications own subscriptions, local order books and other market-data state.

## Contents

* [Installation](#installation)
* [Quick start](#quick-start)
* [Configuration](#configuration)
* [REST API](#rest-api)
* [WebSocket API](#websocket-api)
* [REST API methods](#rest-api-methods)
* [Migrating from v0.x](#migrating-from-v0x)
* [Release notes](#release-notes)
* [Development](#development)
* [Contributors](#contributors)
* [License](#license)

## Installation

Requires Node.js 22.13.0 or later.

```sh
npm install kraken-api-client
```

Version 1 uses native ES modules (ESM). Use a `.mjs` file or set `"type": "module"` in your project's `package.json`.

## Quick start

The package exports `Kraken` as both the default and a named export.

```js
import Kraken from 'kraken-api-client'

const kraken = new Kraken()
const response = await kraken.getTicker({ pair: 'XBTUSD' })

console.log(response.result)
```

### Authenticated REST requests

Supply both the API key and base64-encoded private API secret.

```js
import Kraken from 'kraken-api-client'

const kraken = new Kraken({
  apiKey: process.env.KRAKEN_API_KEY,
  apiSecret: process.env.KRAKEN_API_SECRET,
})

const balances = await kraken.getAccountBalance()

console.log(balances.result)
```

Grant only the permissions required by the application, and never commit or log API credentials.

## Configuration

### Constructor

`new Kraken(options)` accepts one optional object.

| Option | Description | Default |
| --- | --- | --- |
| `apiKey` | Kraken API key | None |
| `apiSecret` | Base64-encoded Kraken private API secret | None |
| `generateNonce` | Function returning the nonce for each authenticated REST request | Monotonic millisecond value |
| `generateOtp` | Optional function returning a one-time password | omitted |
| `restTimeout` | Axios timeout for REST requests, in milliseconds | Axios default (normally no timeout) |
| `socksProxyUri` | SOCKS proxy URI for REST and WebSocket traffic | Direct connection |

Credentials are optional. Public REST calls and public WebSockets work without them. A private operation checks for both `apiKey` and `apiSecret` when it is requested; there is no separate credential-validation step in the constructor.

Kraken returns its normal response envelope, including `error` and `result`. It is not normalized. The binary data export response is the exception; see [REST API](#rest-api).

### Custom nonces and OTP

The default nonce generator is monotonic even when multiple requests start in the same millisecond. Applications that need a different nonce source can supply their own:

```js
const kraken = new Kraken({
  apiKey: process.env.KRAKEN_API_KEY,
  apiSecret: process.env.KRAKEN_API_SECRET,
  generateNonce: () => Date.now(),
  generateOtp: () => process.env.KRAKEN_OTP,
})
```

### SOCKS proxy

`socksProxyUri` routes REST requests, WebSocket token requests and WebSocket upgrades through one shared keep-alive agent. When configured, the client never falls back to a direct connection.

```js
const kraken = new Kraken({
  socksProxyUri: 'socks5h://user:password@127.0.0.1:1080',
})
```

Supported schemes are `socks:`, `socks4:`, `socks4a:`, `socks5:` and `socks5h:`. A host and explicit port are required. `socks5:` and `socks4:` resolve destination names locally; `socks5h:`, `socks4a:` and `socks:` delegate resolution to the proxy.

Invalid URIs throw during construction with a validation message that omits the supplied URI. Proxy credentials are masked in request errors and debug output.

### Debug logging

Logging uses the [`debug`](https://www.npmjs.com/package/debug) package and is disabled by default. Enable the `kraken:*` namespaces before running an application:

```sh
DEBUG=kraken:* node app.js
```

| Namespace | Output |
| --- | --- |
| `kraken:rest` | REST method, endpoint and completion status or predefined failure category |
| `kraken:ws:pub` | Public WebSocket lifecycle events |
| `kraken:ws:auth` | Authenticated WebSocket lifecycle events |

Debug output does not include request bodies, response bodies, API keys, signatures, WebSocket tokens or proxy credentials.

## REST API

All REST methods return a Promise. Pass endpoint parameters in one object using the names from the [Kraken REST API reference](https://docs.kraken.com/api/docs/rest-api/). Examples use Kraken's `XBT` and `XDG` asset codes where applicable.

`retrieveDataExport()` downloads a ZIP, PDF, CSV or TSV export and returns its exact bytes as a Node.js `Buffer`. Kraken JSON error responses are still rejected with the standard structured error described below.

### Authentication

Kraken v0 private REST requests use JSON bodies and are signed with HMAC-SHA512 over the endpoint path and SHA-256 hash of the nonce and body. The client serializes each request once and sends the exact body it signed. The default Axios request transformation is retained only for public requests; private bodies are never transformed after signing.

### Error handling

HTTP and transport failures reject with an `Error`. When available, the error includes:

| Property | Description |
| --- | --- |
| `code` | Sanitized transport/Axios error code or first exchange error |
| `status` | HTTP response status |
| `statusText` | Sanitized HTTP response status text |
| `retryAfter` | Sanitized `Retry-After` header value |
| `method` | Sanitized HTTP method |
| `path` | Sanitized Kraken endpoint path |

Kraken can return HTTP 200 with a non-empty `error` array containing errors (`E...`) and warnings (`W...`). The client rejects when at least one exchange error is present, while preserving the response unchanged when every entry is a warning. In a rejected response, the error message contains the safe exchange error strings and `code` contains the first safe exchange error string.

Redirects are not followed. All exposed string properties are filtered conservatively to avoid exposing credentials, proxy secrets or request data, but treat all error output as sensitive.

## WebSocket API

### Factories

The client provides two factories:

* `newPublicWebSocket(options)` connects to `wss://ws.kraken.com/v2`.
* `newAuthenticatedWebSocket(options)` connects to `wss://ws-auth.kraken.com/v2`.

Each returns an independent [`forever-websocket`](https://www.npmjs.com/package/forever-websocket) v2 instance. Objects passed to `ws.send()` are serialized to JSON automatically.

Connections open automatically by default. Set `automaticOpen: false` to attach listeners before calling `await ws.connect()`. The factories fix the Kraken endpoint and ignore caller-supplied `createWebSocket`, `createConnection` and `followRedirects` options.

### Public channels

Register subscription logic in the `open` handler so it runs after reconnects:

```js
import Kraken from 'kraken-api-client'

const kraken = new Kraken()
const ws = kraken.newPublicWebSocket({ automaticOpen: false })

ws.on('error', () => console.error('WebSocket error'))

ws.on('open', () => {
  ws.send({
    method: 'subscribe',
    params: { channel: 'ticker', symbol: ['BTC/USD'] },
  })
})

ws.on('message', (data) => {
  console.log(JSON.parse(data.toString()))
})

await ws.connect()
```

Call `ws.close()` when the connection is no longer needed. It stops automatic reconnection.

### Authenticated channels and requests

The client requires `apiKey` and `apiSecret`. It requests a fresh REST WebSocket token before each connection and reconnect. For object messages with a `params` object, the token is added automatically without mutating the caller's object:

```js
import Kraken from 'kraken-api-client'

const kraken = new Kraken({
  apiKey: process.env.KRAKEN_API_KEY,
  apiSecret: process.env.KRAKEN_API_SECRET,
})

const ws = kraken.newAuthenticatedWebSocket({ automaticOpen: false })

ws.on('error', () => console.error('WebSocket error'))

ws.on('open', () => {
  ws.send({
    method: 'subscribe',
    params: { channel: 'balances', snapshot: true },
  })
})

await ws.connect()
```

The token is not exposed as a property. An explicitly supplied `params.token` is retained. Token-request failures are emitted through the WebSocket's `error` event, and no WebSocket transport is opened.

### Reconnection and heartbeats

Reconnection is enabled by default with the retry behavior of `forever-websocket`. Public and authenticated connections send `{ method: "ping" }` every 30 seconds by default. Set `ping: null` to disable this heartbeat or provide another `ping` object. Inactivity `timeout` and `connectTimeout` are disabled unless the application supplies them.

All daemon-style timers and reconnection options from `forever-websocket` v2 are supported. Invalid timer and reconnection values throw a `RangeError`. See the [forever-websocket configuration](https://github.com/dutu/forever-websocket/tree/v2.0.0#configuration) for the complete list.

Server-side subscriptions are not restored automatically. Send them again from an `open` listener after connecting and reconnecting. The client does not maintain local order books, message sequences, checksums or other application-level market-data state.

## REST API methods

### Public market data

| Method | Endpoint |
| --- | --- |
| `getServerTime()` | `GET /0/public/Time` |
| `getSystemStatus()` | `GET /0/public/SystemStatus` |
| `getAssetInfo()` | `GET /0/public/Assets` |
| `getTradableAssetPairs()` | `GET /0/public/AssetPairs` |
| `getTicker()` | `GET /0/public/Ticker` |
| `getOHLC()` | `GET /0/public/OHLC` |
| `getOrderBook()` | `GET /0/public/Depth` |
| `getRecentTrades()` | `GET /0/public/Trades` |
| `getRecentSpreads()` | `GET /0/public/Spread` |

### Authenticated APIs

All authenticated methods use `POST`.

| Category | Methods and paths |
| --- | --- |
| Account | `getAccountBalance()` `/0/private/Balance`; `getExtendedBalance()` `/0/private/BalanceEx`; `getTradeBalance()` `/0/private/TradeBalance`; `getOpenOrders()` `/0/private/OpenOrders`; `getClosedOrders()` `/0/private/ClosedOrders`; `queryOrdersInfo()` `/0/private/QueryOrders`; `getTradesHistory()` `/0/private/TradesHistory`; `queryTradesInfo()` `/0/private/QueryTrades`; `getOpenPositions()` `/0/private/OpenPositions`; `getLedgersInfo()` `/0/private/Ledgers`; `queryLedgers()` `/0/private/QueryLedgers`; `getTradeVolume()` `/0/private/TradeVolume` |
| Export | `requestExportReport()` `/0/private/AddExport`; `getExportReportStatus()` `/0/private/ExportStatus`; `retrieveDataExport()` `/0/private/RetrieveExport`; `deleteExportReport()` `/0/private/RemoveExport` |
| Orders | `addOrder()` `/0/private/AddOrder`; `addOrderBatch()` `/0/private/AddOrderBatch`; `editOrder()` `/0/private/EditOrder`; `cancelOrder()` `/0/private/CancelOrder`; `cancelAllOrders()` `/0/private/CancelAll`; `cancelAllOrdersAfter()` `/0/private/CancelAllOrdersAfter`; `cancelOrderBatch()` `/0/private/CancelOrderBatch` |
| Funding | `getDepositMethods()` `/0/private/DepositMethods`; `getDepositAddresses()` `/0/private/DepositAddresses`; `getDepositStatus()` `/0/private/DepositStatus`; `getWithdrawalMethods()` `/0/private/WithdrawMethods`; `getWithdrawalAddresses()` `/0/private/WithdrawAddresses`; `getWithdrawalInformation()` `/0/private/WithdrawInfo`; `withdrawFunds()` `/0/private/Withdraw`; `getWithdrawalsStatus()` `/0/private/WithdrawStatus`; `requestWithdrawalCancelation()` `/0/private/WithdrawCancel`; `requestWalletTransfer()` `/0/private/WalletTransfer` |
| Subaccounts | `createSubaccount()` `/0/private/CreateSubaccount`; `accountTransfer()` `/0/private/AccountTransfer` |
| Earn | `allocateEarnFunds()` `/0/private/Earn/Allocate`; `deallocateEarnFunds()` `/0/private/Earn/Deallocate`; `getEarnAllocationStatus()` `/0/private/Earn/AllocateStatus`; `getEarnDeallocationStatus()` `/0/private/Earn/DeallocateStatus`; `listEarnStrategies()` `/0/private/Earn/Strategies`; `listEarnAllocations()` `/0/private/Earn/Allocations` |
| WebSocket | `getWebsocketsToken()` `/0/private/GetWebSocketsToken` |

## Migrating from v0.x

Version 1 is a breaking release and does not include a v0 compatibility layer.

* **Runtime and packaging:** Requires Node.js 22.13.0 or later, npm and native ESM. Yarn, Plug'n'Play, the PnP loader and `.mjs` source files are removed. Use `import Kraken from 'kraken-api-client'` or `import { Kraken } from 'kraken-api-client'`.
* **Constructor:** Replace the two arguments with one options object. `authentication` and `serviceConfig` are gone.

  ```js
  // v0.x
  const kraken = new Kraken(
    { apiKey, apiSecret },
    { socksProxyUri, logger },
  )

  // v1
  const kraken = new Kraken({ apiKey, apiSecret, socksProxyUri })
  ```

* **REST:** Call REST methods directly on the client, for example `kraken.getTicker()` instead of `kraken.rest.getTickerInformation()`. The preliminary wrapper properties `rest`, `ws` and `agent` are removed.
* **WebSockets:** Use `kraken.newPublicWebSocket()` or `kraken.newAuthenticatedWebSocket()`. The channel objects and automatic subscription restoration on `kraken.ws` are removed; subscribe from the socket's `open` handler. Authenticated sockets still obtain a fresh token per connection and inject it into object messages with `params`. `forever-websocket` v2 no longer applies the old 62-second inactivity timeout unless `timeout` is supplied.
* **Logging:** Custom `logger` configuration is removed. Use `DEBUG=kraken:*` with the `debug` package.
* **Proxy:** `socksProxyUri` remains a constructor option. Endpoint override options `baseUrls` and `webSocketEndpoints` are removed.
* **Timeouts:** `restTimeout` now uses the Axios default when omitted, rather than forcing 5000 ms. An explicit value, including `0`, is passed to Axios.
* **REST method names and endpoints:** `getTickerInformation()` is replaced by `getTicker()`, `getOhclData()` by `getOHLC()`, and `getRecentTradesLedgers()` by `getRecentTrades()`. `getTradableAssetPairs()` now calls `/0/public/AssetPairs`, and `getAccountBalance()` calls `/0/private/Balance`. Preliminary NFT methods with invalid or placeholder paths were removed.
* **Orderbooks:** The application-level `kraken.orderbook` manager is removed. Use `getOrderBook()` for REST snapshots or send public WebSocket `book` and `instrument` messages directly. Applications own snapshot synchronization, incremental updates, sequence handling and checksum validation.
* **Authentication failures:** Constructing a client with incomplete credentials still succeeds for public access. Private REST calls reject when invoked, and `newAuthenticatedWebSocket()` throws synchronously.

### Removed and replaced dependencies

`eventemitter3` is no longer needed because WebSocket factories expose `forever-websocket` directly. `crc-32` was removed with the application-level orderbook manager. `isomorphic-ws` was removed because the package is Node.js-only. `ws` is retained as a direct dependency for the authenticated WebSocket transport. `uniqid` was removed because v1 no longer creates synthetic request IDs. `forever-websocket` was upgraded to v2, and `debug` was added for logging.

## Release notes

See [GitHub Releases](https://github.com/dutu/kraken-api-client/releases) for release notes. A separate changelog is not maintained.

## Development

See [DEVELOPMENT.md](DEVELOPMENT.md) for unit tests, read-only integration tests, credentials and CI details.

## Contributors

* [dutu](https://github.com/dutu)

## License

[MIT](LICENSE)
