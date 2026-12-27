/** @module kraken-api-client */

import Debug from 'debug'
import { createSocksAgent } from './proxy.js'
import {
  createNonceGenerator,
  restUrl,
  sendRequest,
  signRequest,
} from './rest.js'
import {
  createAuthenticatedWebSocket,
  createPublicWebSocket,
} from './websocket.js'

const dbgRest = Debug('kraken:rest')

/**
 * Kraken Spot REST and WebSocket API client.
 */
export class Kraken {
  #apiKey
  #apiSecret
  #generateNonce
  #generateOtp
  #restTimeout
  #socksProxyUri
  #agent

  /**
   * Creates a Kraken client. Credentials are optional and are only checked when
   * an authenticated REST or WebSocket operation is requested.
   *
   * @param {Object} [options]
   * @param {string} [options.apiKey]
   * @param {string} [options.apiSecret] - Base64-encoded private API secret
   * @param {() => number|string} [options.generateNonce]
   * @param {() => string} [options.generateOtp]
   * @param {number} [options.restTimeout] - Axios timeout in milliseconds
   * @param {string} [options.socksProxyUri] - SOCKS proxy URI with host and port
   */
  constructor({
    apiKey = '',
    apiSecret = '',
    generateNonce = createNonceGenerator(),
    generateOtp,
    restTimeout,
    socksProxyUri,
  } = {}) {
    this.#apiKey = apiKey
    this.#apiSecret = apiSecret
    this.#generateNonce = generateNonce
    this.#generateOtp = generateOtp
    this.#restTimeout = restTimeout
    this.#socksProxyUri = socksProxyUri
    this.#agent = socksProxyUri === undefined ? undefined : createSocksAgent(socksProxyUri)
  }

  #checkCredentials() {
    if (
      typeof this.#apiKey !== 'string' || this.#apiKey.trim() === '' ||
      typeof this.#apiSecret !== 'string' || this.#apiSecret.trim() === ''
    ) {
      throw new Error('Authentication requires apiKey and apiSecret')
    }
  }

  #baseConfig(method, path) {
    const config = {
      method,
      url: restUrl + path,
    }
    if (this.#agent) {
      config.httpAgent = this.#agent
      config.httpsAgent = this.#agent
      config.proxy = false
    }
    if (this.#restTimeout !== undefined) config.timeout = this.#restTimeout
    return config
  }

  async #requestPublic(path, params = {}) {
    const config = {
      ...this.#baseConfig('GET', path),
      params: params ?? {},
    }
    return sendRequest(
      config,
      path,
      [this.#apiKey, this.#apiSecret],
      dbgRest,
      this.#socksProxyUri,
    )
  }

  async #requestAuthenticated(path, params = {}, responseType) {
    this.#checkCredentials()

    const nonce = this.#generateNonce()
    if (nonce === undefined || nonce === null || nonce === '') {
      throw new Error('generateNonce must return a non-empty value')
    }

    const requestParameters = { ...(params ?? {}), nonce }
    if (this.#generateOtp !== undefined) {
      const otp = this.#generateOtp()
      if (otp !== undefined && otp !== null && otp !== '') requestParameters.otp = otp
    }

    const body = JSON.stringify(requestParameters)
    const signature = signRequest(this.#apiSecret, path, body, nonce)
    const config = {
      ...this.#baseConfig('POST', path),
      ...(responseType === undefined ? {} : { responseType }),
      data: body,
      params: {},
      headers: {
        'API-Key': this.#apiKey,
        'API-Sign': signature,
        'Content-Type': 'application/json',
      },
      // Sign and send the exact same serialized JSON body.
      transformRequest: [(data) => data],
    }

    return sendRequest(
      config,
      path,
      [this.#apiKey, this.#apiSecret, signature, body],
      dbgRest,
      this.#socksProxyUri,
    )
  }

  // Public market data

  /** @returns {Promise<*>} Current Kraken server time. */
  getServerTime(params) {
    return this.#requestPublic('/0/public/Time', params)
  }

  /** @returns {Promise<*>} Current Kraken system status. */
  getSystemStatus(params) {
    return this.#requestPublic('/0/public/SystemStatus', params)
  }

  /** @returns {Promise<*>} Asset metadata. */
  getAssetInfo(params) {
    return this.#requestPublic('/0/public/Assets', params)
  }

  /** @returns {Promise<*>} Tradable asset-pair metadata. */
  getTradableAssetPairs(params) {
    return this.#requestPublic('/0/public/AssetPairs', params)
  }

  /** @returns {Promise<*>} Ticker information. */
  getTicker(params) {
    return this.#requestPublic('/0/public/Ticker', params)
  }

  /** @returns {Promise<*>} OHLC data. */
  getOHLC(params) {
    return this.#requestPublic('/0/public/OHLC', params)
  }

  /** @returns {Promise<*>} Market depth. */
  getOrderBook(params) {
    return this.#requestPublic('/0/public/Depth', params)
  }

  /** @returns {Promise<*>} Recent public trades. */
  getRecentTrades(params) {
    return this.#requestPublic('/0/public/Trades', params)
  }

  /** @returns {Promise<*>} Recent bid/ask spreads. */
  getRecentSpreads(params) {
    return this.#requestPublic('/0/public/Spread', params)
  }

  // Account data

  /** @returns {Promise<*>} Account balances. */
  getAccountBalance(params) {
    return this.#requestAuthenticated('/0/private/Balance', params)
  }

  /** @returns {Promise<*>} Extended account balances. */
  getExtendedBalance(params) {
    return this.#requestAuthenticated('/0/private/BalanceEx', params)
  }

  /** @returns {Promise<*>} Trade balance. */
  getTradeBalance(params) {
    return this.#requestAuthenticated('/0/private/TradeBalance', params)
  }

  /** @returns {Promise<*>} Open orders. */
  getOpenOrders(params) {
    return this.#requestAuthenticated('/0/private/OpenOrders', params)
  }

  /** @returns {Promise<*>} Closed orders. */
  getClosedOrders(params) {
    return this.#requestAuthenticated('/0/private/ClosedOrders', params)
  }

  /** @returns {Promise<*>} Information for selected orders. */
  queryOrdersInfo(params) {
    return this.#requestAuthenticated('/0/private/QueryOrders', params)
  }

  /** @returns {Promise<*>} Trade history. */
  getTradesHistory(params) {
    return this.#requestAuthenticated('/0/private/TradesHistory', params)
  }

  /** @returns {Promise<*>} Information for selected trades. */
  queryTradesInfo(params) {
    return this.#requestAuthenticated('/0/private/QueryTrades', params)
  }

  /** @returns {Promise<*>} Open positions. */
  getOpenPositions(params) {
    return this.#requestAuthenticated('/0/private/OpenPositions', params)
  }

  /** @returns {Promise<*>} Ledger entries. */
  getLedgersInfo(params) {
    return this.#requestAuthenticated('/0/private/Ledgers', params)
  }

  /** @returns {Promise<*>} Information for selected ledger entries. */
  queryLedgers(params) {
    return this.#requestAuthenticated('/0/private/QueryLedgers', params)
  }

  /** @returns {Promise<*>} Trading volume. */
  getTradeVolume(params) {
    return this.#requestAuthenticated('/0/private/TradeVolume', params)
  }

  // Data exports

  /** @returns {Promise<*>} Export request result. */
  requestExportReport(params) {
    return this.#requestAuthenticated('/0/private/AddExport', params)
  }

  /** @returns {Promise<*>} Export status. */
  getExportReportStatus(params) {
    return this.#requestAuthenticated('/0/private/ExportStatus', params)
  }

  /** @returns {Promise<Buffer>} Exported file bytes, or a structured error for a Kraken JSON error response. */
  retrieveDataExport(params) {
    return this.#requestAuthenticated('/0/private/RetrieveExport', params, 'arraybuffer')
  }

  /** @returns {Promise<*>} Export removal result. */
  deleteExportReport(params) {
    return this.#requestAuthenticated('/0/private/RemoveExport', params)
  }

  // Orders

  /** @returns {Promise<*>} Add-order result. */
  addOrder(params) {
    return this.#requestAuthenticated('/0/private/AddOrder', params)
  }

  /** @returns {Promise<*>} Batch add-order result. */
  addOrderBatch(params) {
    return this.#requestAuthenticated('/0/private/AddOrderBatch', params)
  }

  /** @returns {Promise<*>} Edit-order result. */
  editOrder(params) {
    return this.#requestAuthenticated('/0/private/EditOrder', params)
  }

  /** @returns {Promise<*>} Cancel-order result. */
  cancelOrder(params) {
    return this.#requestAuthenticated('/0/private/CancelOrder', params)
  }

  /** @returns {Promise<*>} Cancel-all-orders result. */
  cancelAllOrders(params) {
    return this.#requestAuthenticated('/0/private/CancelAll', params)
  }

  /** @returns {Promise<*>} Result of scheduling an order-dead-man switch. */
  cancelAllOrdersAfter(params) {
    return this.#requestAuthenticated('/0/private/CancelAllOrdersAfter', params)
  }

  /** @returns {Promise<*>} Batch cancel-order result. */
  cancelOrderBatch(params) {
    return this.#requestAuthenticated('/0/private/CancelOrderBatch', params)
  }

  // Funding

  /** @returns {Promise<*>} Deposit methods. */
  getDepositMethods(params) {
    return this.#requestAuthenticated('/0/private/DepositMethods', params)
  }

  /** @returns {Promise<*>} Deposit addresses. */
  getDepositAddresses(params) {
    return this.#requestAuthenticated('/0/private/DepositAddresses', params)
  }

  /** @returns {Promise<*>} Deposit status. */
  getDepositStatus(params) {
    return this.#requestAuthenticated('/0/private/DepositStatus', params)
  }

  /** @returns {Promise<*>} Withdrawal methods. */
  getWithdrawalMethods(params) {
    return this.#requestAuthenticated('/0/private/WithdrawMethods', params)
  }

  /** @returns {Promise<*>} Withdrawal addresses. */
  getWithdrawalAddresses(params) {
    return this.#requestAuthenticated('/0/private/WithdrawAddresses', params)
  }

  /** @returns {Promise<*>} Withdrawal information. */
  getWithdrawalInformation(params) {
    return this.#requestAuthenticated('/0/private/WithdrawInfo', params)
  }

  /** @returns {Promise<*>} Withdrawal result. */
  withdrawFunds(params) {
    return this.#requestAuthenticated('/0/private/Withdraw', params)
  }

  /** @returns {Promise<*>} Withdrawal status. */
  getWithdrawalsStatus(params) {
    return this.#requestAuthenticated('/0/private/WithdrawStatus', params)
  }

  /** @returns {Promise<*>} Withdrawal cancellation result. */
  requestWithdrawalCancelation(params) {
    return this.#requestAuthenticated('/0/private/WithdrawCancel', params)
  }

  /** @returns {Promise<*>} Wallet-transfer result. */
  requestWalletTransfer(params) {
    return this.#requestAuthenticated('/0/private/WalletTransfer', params)
  }

  // Subaccounts

  /** @returns {Promise<*>} Subaccount creation result. */
  createSubaccount(params) {
    return this.#requestAuthenticated('/0/private/CreateSubaccount', params)
  }

  /** @returns {Promise<*>} Account-transfer result. */
  accountTransfer(params) {
    return this.#requestAuthenticated('/0/private/AccountTransfer', params)
  }

  // Earn

  /** @returns {Promise<*>} Earn allocation result. */
  allocateEarnFunds(params) {
    return this.#requestAuthenticated('/0/private/Earn/Allocate', params)
  }

  /** @returns {Promise<*>} Earn deallocation result. */
  deallocateEarnFunds(params) {
    return this.#requestAuthenticated('/0/private/Earn/Deallocate', params)
  }

  /** @returns {Promise<*>} Earn allocation status. */
  getEarnAllocationStatus(params) {
    return this.#requestAuthenticated('/0/private/Earn/AllocateStatus', params)
  }

  /** @returns {Promise<*>} Earn deallocation status. */
  getEarnDeallocationStatus(params) {
    return this.#requestAuthenticated('/0/private/Earn/DeallocateStatus', params)
  }

  /** @returns {Promise<*>} Available Earn strategies. */
  listEarnStrategies(params) {
    return this.#requestAuthenticated('/0/private/Earn/Strategies', params)
  }

  /** @returns {Promise<*>} Earn allocations. */
  listEarnAllocations(params) {
    return this.#requestAuthenticated('/0/private/Earn/Allocations', params)
  }

  /** @returns {Promise<*>} A short-lived WebSocket authentication token. */
  getWebsocketsToken(params) {
    return this.#requestAuthenticated('/0/private/GetWebSocketsToken', params)
  }

  /**
   * Creates a public Kraken v2 WebSocket.
   *
   * @param {Object} [options] - Options forwarded to forever-websocket.
   * @returns {import('forever-websocket').ForeverWebSocket}
   */
  newPublicWebSocket(options = {}) {
    return createPublicWebSocket(options, this.#agent)
  }

  /**
   * Creates an authenticated Kraken v2 WebSocket. A fresh token is requested
   * for each connection attempt and injected into object messages with `params`.
   *
   * @param {Object} [options] - Options forwarded to forever-websocket.
   * @returns {import('forever-websocket').ForeverWebSocket}
   * @throws {Error} If API credentials are incomplete.
   */
  newAuthenticatedWebSocket(options = {}) {
    this.#checkCredentials()
    return createAuthenticatedWebSocket(
      options,
      async () => {
        const response = await this.getWebsocketsToken()
        const token = response?.result?.token
        if (typeof token !== 'string' || token === '') {
          throw new Error('Kraken WebSocket token response did not include a token')
        }
        return token
      },
      this.#agent,
    )
  }
}

export default Kraken
