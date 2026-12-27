# kraken-api-client

[![Tests](https://github.com/dutu/kraken-api-client/actions/workflows/nodejs-ci.yml/badge.svg)](https://github.com/dutu/kraken-api-client/actions/workflows/nodejs-ci.yml)

**kraken-api-client** is a lightweight, stateless Node.js wrapper for the Kraken Spot REST and WebSocket v2 APIs, with automatic WebSocket reconnection and optional SOCKS proxy routing.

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

The package uses native ES modules (ESM). Use a `.mjs` file or set `"type": "module"` in your project's `package.json`.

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
| `generateNonce` | Function returning the nonce for each authenticated REST request | Increasing millisecond-based value |
| `generateOtp` | Function returning a one-time password for each authenticated REST request | None |
| `restTimeout` | Axios timeout for REST requests, in milliseconds | Axios default (normally no timeout) |
| `socksProxyUri` | SOCKS proxy URI for REST and WebSocket traffic | Direct connection |

Credentials are optional for public requests. Private REST methods reject if either credential is missing, and `newAuthenticatedWebSocket()` throws synchronously. An explicit `restTimeout` of `0` disables the REST timeout.

### Custom nonces and OTP

The default nonce generator returns a strictly increasing value per client instance, even within the same millisecond. A custom `generateNonce` function must return strictly increasing positive integer nonces for the API key. Coordinate nonce generation if multiple clients or processes share a key.

If the API key requires two-factor authentication, supply a synchronous `generateOtp` function that returns the current one-time password when a private REST request is prepared.

### SOCKS proxy

`socksProxyUri` routes REST requests, WebSocket token requests and WebSocket connections through a shared SOCKS agent. If the proxy fails, client-managed connections do not fall back to a direct connection.

```js
const kraken = new Kraken({
  socksProxyUri: 'socks5h://user:password@127.0.0.1:1080',
})
```

Supported schemes are `socks:`, `socks4:`, `socks4a:`, `socks5:` and `socks5h:`. A host and explicit port are required. `socks5:` and `socks4:` resolve destination names locally; `socks5h:`, `socks4a:` and `socks:` delegate resolution to the proxy.

Invalid proxy URIs throw during construction without including the supplied URI in the validation error. Do not log or share proxy credentials.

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

All REST methods return a Promise. Pass endpoint parameters in one object using the names from the [Kraken REST API reference](https://docs.kraken.com/api/docs/rest-api/). Methods that do not require parameters can be called without arguments.

Successful responses preserve Kraken's `error` and `result` envelope without normalization. The exception is `retrieveDataExport()`, which returns a Node.js `Buffer` containing the ZIP, PDF, CSV or TSV export. JSON error responses from this endpoint are still handled as errors.

### Authentication

Private Spot REST requests use JSON bodies. The client generates the nonce and HMAC-SHA512 signature automatically, serializing the body once and sending the exact representation used for signing.

### Error handling

HTTP, transport and exchange failures reject with a standard JavaScript `Error`. The following properties are available when applicable:

| Property | Description |
| --- | --- |
| `code` | Exchange error string or underlying transport error code |
| `status` | HTTP response status |
| `statusText` | HTTP response status text |
| `retryAfter` | `Retry-After` header value |
| `method` | HTTP request method |
| `path` | Kraken endpoint path |

Kraken can report an exchange error with HTTP status 200. Warnings (`W...`) alone do not reject a request; the response is returned unchanged. For exchange failures, `code` contains the first error string that passes sanitization, when available.

- HTTP redirects are not followed.
- Error details are filtered on a best-effort basis to reduce credential and request-data exposure. HTTP 401 and 403 errors omit the response body message. Treat error output as sensitive.
- The client does not implement rate limiting or automatic retries. Applications must manage request frequency according to Kraken's limits.
- Following a timeout or transport failure, state-changing requests may already have been processed. Verify the outcome before retrying.

## WebSocket API

### Factories

The client provides two factories:

* `newPublicWebSocket(options)` connects to `wss://ws.kraken.com/v2`.
* `newAuthenticatedWebSocket(options)` connects to `wss://ws-auth.kraken.com/v2`.

Each returns an independent [`forever-websocket`](https://www.npmjs.com/package/forever-websocket) v2 instance. Objects passed to `ws.send()` are serialized to JSON automatically.

Connections open automatically by default. Set `automaticOpen: false` to register handlers before calling `connect()`.

The factories select the Kraken endpoint and ignore `createWebSocket`, `createConnection` and `followRedirects` constructor options. Do not replace the underlying transport with `updateOptions()` if relying on the client's authentication or SOCKS routing.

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

### Authenticated channels and requests

Authenticated connections require `apiKey` and `apiSecret`, including permission to obtain a WebSocket token. The client obtains a fresh token before each connection attempt and adds it to outgoing object messages with a `params` object, without mutating the supplied message:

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

An explicitly supplied `params.token` is retained. Serialized strings are sent unchanged. If a token request fails, no WebSocket transport is opened for that attempt; an `error` listener can observe the failure, and automatic retries follow the reconnection configuration.

### Connection options and lifecycle

Both factories accept options from `forever-websocket` v2. Invalid timer and reconnection settings throw a `RangeError`.

| Option | Description | Default |
| --- | --- | --- |
| `automaticOpen` | Start connecting on construction | `true` |
| `reconnect` | Reconnection options; `null` disables retries | Enabled |
| `ping` | Heartbeat options; `null` disables heartbeats | Kraken JSON ping every 30 seconds |
| `connectTimeout` | Connection establishment timeout, in ms | Disabled |
| `timeout` | Inactivity timeout, in ms | Disabled |

`await ws.connect()` waits for connection setup, not necessarily for the socket to open. Send messages from an `open` handler or when the socket is open. Call `ws.close()` to stop automatic reconnection. `ws.readyState` is `undefined` when no underlying WebSocket is attached, including after a closed connection is released.

An `error` listener is recommended for diagnostics, but automatic recovery from recoverable errors does not require one. See the [forever-websocket documentation](https://github.com/dutu/forever-websocket/tree/v2.0.0#configuration) for options and [connection lifecycle](https://github.com/dutu/forever-websocket/blob/v2.0.0/ADVANCED_USAGE.md#connection-lifecycle) for event ordering.

### Subscription management

Server-side subscriptions are not restored automatically. Restore them from an `open` handler on each connection. Do not automatically replay state-changing requests after reconnecting.

The client does not maintain local order books, message sequences, checksums or other application-level market-data state. See the [Kraken WebSocket v2 reference](https://docs.kraken.com/exchange/api-reference/spot-websocket) for supported channels and request formats.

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

All paths below start with `POST /0/private/`.

#### Account data

| Method | Path suffix |
| --- | --- |
| `getAccountBalance()` | `Balance` |
| `getExtendedBalance()` | `BalanceEx` |
| `getTradeBalance()` | `TradeBalance` |
| `getOpenOrders()` | `OpenOrders` |
| `getClosedOrders()` | `ClosedOrders` |
| `queryOrdersInfo()` | `QueryOrders` |
| `getTradesHistory()` | `TradesHistory` |
| `queryTradesInfo()` | `QueryTrades` |
| `getOpenPositions()` | `OpenPositions` |
| `getLedgersInfo()` | `Ledgers` |
| `queryLedgers()` | `QueryLedgers` |
| `getTradeVolume()` | `TradeVolume` |

#### Data exports

| Method | Path suffix |
| --- | --- |
| `requestExportReport()` | `AddExport` |
| `getExportReportStatus()` | `ExportStatus` |
| `retrieveDataExport()` | `RetrieveExport` |
| `deleteExportReport()` | `RemoveExport` |

#### Orders

| Method | Path suffix |
| --- | --- |
| `addOrder()` | `AddOrder` |
| `addOrderBatch()` | `AddOrderBatch` |
| `editOrder()` | `EditOrder` |
| `cancelOrder()` | `CancelOrder` |
| `cancelAllOrders()` | `CancelAll` |
| `cancelAllOrdersAfter()` | `CancelAllOrdersAfter` |
| `cancelOrderBatch()` | `CancelOrderBatch` |

#### Funding

| Method | Path suffix |
| --- | --- |
| `getDepositMethods()` | `DepositMethods` |
| `getDepositAddresses()` | `DepositAddresses` |
| `getDepositStatus()` | `DepositStatus` |
| `getWithdrawalMethods()` | `WithdrawMethods` |
| `getWithdrawalAddresses()` | `WithdrawAddresses` |
| `getWithdrawalInformation()` | `WithdrawInfo` |
| `withdrawFunds()` | `Withdraw` |
| `getWithdrawalsStatus()` | `WithdrawStatus` |
| `requestWithdrawalCancelation()` | `WithdrawCancel` |
| `requestWalletTransfer()` | `WalletTransfer` |

#### Subaccounts

| Method | Path suffix |
| --- | --- |
| `createSubaccount()` | `CreateSubaccount` |
| `accountTransfer()` | `AccountTransfer` |

#### Earn

| Method | Path suffix |
| --- | --- |
| `allocateEarnFunds()` | `Earn/Allocate` |
| `deallocateEarnFunds()` | `Earn/Deallocate` |
| `getEarnAllocationStatus()` | `Earn/AllocateStatus` |
| `getEarnDeallocationStatus()` | `Earn/DeallocateStatus` |
| `listEarnStrategies()` | `Earn/Strategies` |
| `listEarnAllocations()` | `Earn/Allocations` |

#### WebSocket authentication

| Method | Path suffix |
| --- | --- |
| `getWebsocketsToken()` | `GetWebSocketsToken` |

## Migrating from v0.x

Version 1 is a breaking release with no v0 compatibility layer.

- **Runtime:** Node.js 22.13+ and native ESM.
- **Constructor:** Combine credentials and configuration in a single options object: `new Kraken({ apiKey, apiSecret, socksProxyUri })`.
- **REST:** Call methods directly on the client, for example `kraken.getTicker()` instead of `kraken.rest.getTickerInformation()`. See [REST API methods](#rest-api-methods) for the updated names. Legacy NFT methods have been removed.
- **WebSockets:** Replace `kraken.ws` with `newPublicWebSocket()` or `newAuthenticatedWebSocket()`. Restore subscriptions on each `open` event.
- **Order books:** `kraken.orderbook` has been removed. Applications now manage local order books.
- **Configuration:** Use `DEBUG=kraken:*` instead of a custom logger. Endpoint overrides and `kraken.agent` have been removed. Set `restTimeout` and WebSocket `timeout` explicitly if needed; neither is enabled by default.

See [release notes](#release-notes) for the full list of changes.

## Release notes

See [GitHub Releases](https://github.com/dutu/kraken-api-client/releases) for release notes. A separate changelog is not maintained.

## Development

See [DEVELOPMENT.md](DEVELOPMENT.md) for unit tests, read-only integration tests, credentials and CI details.

## Contributors

* [dutu](https://github.com/dutu)

## License

[MIT](LICENSE)
