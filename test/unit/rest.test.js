import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { stripVTControlCharacters } from 'node:util'
import axios, { AxiosHeaders } from 'axios'
import Debug from 'debug'
import Kraken from 'kraken-api-client'
import { createNonceGenerator, signRequest } from '../../src/rest.js'
import { startHttpTarget } from '../helpers/servers.js'

const apiKey = 'test-key'
const apiSecret = Buffer.from('test-secret').toString('base64')
const originalAdapter = axios.defaults.adapter
const originalTimeout = axios.defaults.timeout
const originalTransformRequest = axios.defaults.transformRequest

let adapter

beforeEach(function (t) {
  t.mock.method(Date, 'now', () => 1700000000000)
  adapter = t.mock.fn(async () => ({ status: 200, statusText: 'OK', data: { error: [], result: { ok: true } } }))
  axios.defaults.adapter = adapter
})

afterEach(function () {
  axios.defaults.adapter = originalAdapter
  axios.defaults.timeout = originalTimeout
  axios.defaults.transformRequest = originalTransformRequest
})

function request(method, path) {
  assert.equal(adapter.mock.callCount(), 1)
  const [config] = adapter.mock.calls[0].arguments
  assert.equal(config.method, method.toLowerCase())
  assert.equal(config.url, 'https://api.kraken.com' + path)
  return config
}

function expectedSignature(path, body, nonce) {
  const nonceHash = createHash('sha256').update(String(nonce) + body).digest('binary')
  return createHmac('sha512', Buffer.from(apiSecret, 'base64'))
    .update(path + nonceHash, 'binary')
    .digest('base64')
}

describe('Constructor', function () {
  it('allows public construction without credentials', async function () {
    const kraken = new Kraken()
    assert.deepEqual(await kraken.getServerTime(), { error: [], result: { ok: true } })
    const { headers, params } = request('GET', '/0/public/Time')
    assert.deepEqual(params, {})
    assert.equal(headers.get('API-Key'), undefined)
    assert.equal(headers.get('API-Sign'), undefined)
    assert.equal(adapter.mock.calls[0].arguments[0].maxRedirects, 0)
  })

  it('rejects incomplete credentials only when authentication is needed', async function () {
    for (const options of [{ apiKey }, { apiSecret }, { apiKey: ' ', apiSecret: ' ' }]) {
      const kraken = new Kraken(options)
      await assert.rejects(kraken.getAccountBalance(), {
        message: 'Authentication requires apiKey and apiSecret',
      })
    }
    assert.equal(adapter.mock.callCount(), 0)
  })
})

describe('Public REST', function () {
  for (const [method, path] of [
    ['getServerTime', '/0/public/Time'],
    ['getSystemStatus', '/0/public/SystemStatus'],
    ['getAssetInfo', '/0/public/Assets'],
    ['getTradableAssetPairs', '/0/public/AssetPairs'],
    ['getTicker', '/0/public/Ticker'],
    ['getOHLC', '/0/public/OHLC'],
    ['getOrderBook', '/0/public/Depth'],
    ['getRecentTrades', '/0/public/Trades'],
    ['getRecentSpreads', '/0/public/Spread'],
  ]) {
    it(`${method}() sends GET ${path} without credentials`, async function () {
      const kraken = new Kraken({ apiKey, apiSecret })
      await kraken[method]({ pair: 'XBTUSD' })
      const config = request('GET', path)
      assert.deepEqual(config.params, { pair: 'XBTUSD' })
      assert.equal(config.headers.get('API-Key'), undefined)
      assert.equal(config.headers.get('API-Sign'), undefined)
    })
  }

  it('uses the configured Axios default when restTimeout is omitted', async function () {
    axios.defaults.timeout = 2000
    await new Kraken().getServerTime()
    assert.equal(request('GET', '/0/public/Time').timeout, 2000)
  })

  it('passes an explicit restTimeout, including zero, to Axios', async function () {
    axios.defaults.timeout = 2000
    await new Kraken({ restTimeout: 0 }).getServerTime()
    assert.equal(request('GET', '/0/public/Time').timeout, 0)
  })
})

describe('Authenticated REST', function () {
  for (const [method, path] of [
    ['getAccountBalance', '/0/private/Balance'],
    ['getExtendedBalance', '/0/private/BalanceEx'],
    ['getTradeBalance', '/0/private/TradeBalance'],
    ['getOpenOrders', '/0/private/OpenOrders'],
    ['getClosedOrders', '/0/private/ClosedOrders'],
    ['queryOrdersInfo', '/0/private/QueryOrders'],
    ['getTradesHistory', '/0/private/TradesHistory'],
    ['queryTradesInfo', '/0/private/QueryTrades'],
    ['getOpenPositions', '/0/private/OpenPositions'],
    ['getLedgersInfo', '/0/private/Ledgers'],
    ['queryLedgers', '/0/private/QueryLedgers'],
    ['getTradeVolume', '/0/private/TradeVolume'],
    ['requestExportReport', '/0/private/AddExport'],
    ['getExportReportStatus', '/0/private/ExportStatus'],
    ['retrieveDataExport', '/0/private/RetrieveExport'],
    ['deleteExportReport', '/0/private/RemoveExport'],
    ['addOrder', '/0/private/AddOrder'],
    ['addOrderBatch', '/0/private/AddOrderBatch'],
    ['editOrder', '/0/private/EditOrder'],
    ['cancelOrder', '/0/private/CancelOrder'],
    ['cancelAllOrders', '/0/private/CancelAll'],
    ['cancelAllOrdersAfter', '/0/private/CancelAllOrdersAfter'],
    ['cancelOrderBatch', '/0/private/CancelOrderBatch'],
    ['getDepositMethods', '/0/private/DepositMethods'],
    ['getDepositAddresses', '/0/private/DepositAddresses'],
    ['getDepositStatus', '/0/private/DepositStatus'],
    ['getWithdrawalMethods', '/0/private/WithdrawMethods'],
    ['getWithdrawalAddresses', '/0/private/WithdrawAddresses'],
    ['getWithdrawalInformation', '/0/private/WithdrawInfo'],
    ['withdrawFunds', '/0/private/Withdraw'],
    ['getWithdrawalsStatus', '/0/private/WithdrawStatus'],
    ['requestWithdrawalCancelation', '/0/private/WithdrawCancel'],
    ['requestWalletTransfer', '/0/private/WalletTransfer'],
    ['createSubaccount', '/0/private/CreateSubaccount'],
    ['accountTransfer', '/0/private/AccountTransfer'],
    ['allocateEarnFunds', '/0/private/Earn/Allocate'],
    ['deallocateEarnFunds', '/0/private/Earn/Deallocate'],
    ['getEarnAllocationStatus', '/0/private/Earn/AllocateStatus'],
    ['getEarnDeallocationStatus', '/0/private/Earn/DeallocateStatus'],
    ['listEarnStrategies', '/0/private/Earn/Strategies'],
    ['listEarnAllocations', '/0/private/Earn/Allocations'],
    ['getWebsocketsToken', '/0/private/GetWebSocketsToken'],
  ]) {
    it(`${method}() sends authenticated POST ${path}`, async function () {
      const kraken = new Kraken({ apiKey, apiSecret })
      await kraken[method]({})
      const [config] = adapter.mock.calls.at(-1).arguments
      assert.equal(config.method, 'post')
      assert.equal(config.url, 'https://api.kraken.com' + path)
      assert.equal(config.headers.get('API-Key'), apiKey)
      assert.equal(typeof config.headers.get('API-Sign'), 'string')
    })
  }

  it('serializes, signs and sends the same JSON body', async function () {
    const kraken = new Kraken({ apiKey, apiSecret, restTimeout: 5000 })
    const params = { ordertype: 'limit price', volume: '0.25' }
    const result = await kraken.addOrder(params)

    assert.deepEqual(result, { error: [], result: { ok: true } })
    const config = request('POST', '/0/private/AddOrder')
    const body = '{"ordertype":"limit price","volume":"0.25","nonce":1700000000000}'
    const signature = expectedSignature('/0/private/AddOrder', body, 1700000000000)

    assert.equal(config.data, body)
    assert.deepEqual(config.params, {})
    assert.equal(config.timeout, 5000)
    assert.equal(config.headers.get('Content-Type'), 'application/json')
    assert.equal(config.headers.get('API-Key'), apiKey)
    assert.equal(config.headers.get('API-Sign'), signature)
    assert.equal(signRequest(apiSecret, '/0/private/AddOrder', body, 1700000000000), signature)
  })

  it('requests data exports as binary and preserves the exact bytes', async function (t) {
    const exportedFile = Buffer.from([
      0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x80, 0x00, 0xc3, 0x28,
    ])
    const target = await startHttpTarget((request, response) => {
      response.setHeader('content-type', 'application/zip')
      response.end(exportedFile)
    })
    t.after(() => target.close())
    const httpAdapter = axios.getAdapter('http')
    axios.defaults.adapter = (config) => httpAdapter({
      ...config,
      url: new URL(config.url).pathname,
      baseURL: target.httpUrl,
    })
    const kraken = new Kraken({ apiKey, apiSecret })

    const result = await kraken.retrieveDataExport({ report: 'test-report' })

    assert.ok(Buffer.isBuffer(result))
    assert.deepEqual(result, exportedFile)
    assert.equal(target.state.requests[0].url, '/0/private/RetrieveExport')
  })

  it('rejects JSON Kraken errors returned as binary response data', async function () {
    adapter.mock.mockImplementation(async () => ({
      status: 200,
      statusText: 'OK',
      data: Buffer.from(JSON.stringify({
        error: ['EGeneral:Invalid arguments'],
        result: {},
      })),
    }))
    const kraken = new Kraken({ apiKey, apiSecret })

    await assert.rejects(kraken.retrieveDataExport({ report: 'missing-report' }), {
      message: 'EGeneral:Invalid arguments',
      code: 'EGeneral:Invalid arguments',
      status: 200,
      method: 'POST',
      path: '/0/private/RetrieveExport',
    })
  })

  it('includes JSON messages from rejected binary responses', async function () {
    adapter.mock.mockImplementation(async (config) => {
      throw new axios.AxiosError(
        'Request failed',
        'ERR_BAD_REQUEST',
        config,
        undefined,
        {
          status: 400,
          statusText: 'Bad Request',
          data: Buffer.from(JSON.stringify({
            error: ['EGeneral:Invalid arguments'],
          })),
        },
      )
    })
    const kraken = new Kraken({ apiKey, apiSecret })

    await assert.rejects(kraken.retrieveDataExport({ report: 'missing-report' }), {
      message: '400 Bad Request: EGeneral:Invalid arguments',
      code: 'ERR_BAD_REQUEST',
      status: 400,
      method: 'POST',
      path: '/0/private/RetrieveExport',
    })
  })

  it('preserves nested order objects in batch order requests', async function () {
    const kraken = new Kraken({ apiKey, apiSecret })
    const orders = [
      { pair: 'XBTUSD', type: 'buy', ordertype: 'limit', price: '30000', volume: '0.01' },
      { pair: 'ETHUSD', type: 'sell', ordertype: 'limit', price: '4000', volume: '0.02' },
    ]
    const params = Object.freeze({ orders, validate: true })
    await kraken.addOrderBatch(params)

    const config = request('POST', '/0/private/AddOrderBatch')
    const body = JSON.stringify({ orders, validate: true, nonce: 1700000000000 })
    assert.equal(config.data, body)
    assert.deepEqual(JSON.parse(config.data).orders, orders)
    assert.equal(config.headers.get('Content-Type'), 'application/json')
    assert.equal(
      config.headers.get('API-Sign'),
      expectedSignature('/0/private/AddOrderBatch', body, 1700000000000),
    )
    assert.deepEqual(params, { orders, validate: true })
  })

  it('uses generateNonce and generateOtp for every authenticated request', async function () {
    let nonce = 100
    const kraken = new Kraken({
      apiKey,
      apiSecret,
      generateNonce: () => nonce++,
      generateOtp: () => '123456',
    })

    await kraken.getOpenOrders({ userref: 7 })
    const first = request('POST', '/0/private/OpenOrders')
    const body = '{"userref":7,"nonce":100,"otp":"123456"}'
    assert.equal(first.data, body)
    assert.equal(first.headers.get('API-Sign'), expectedSignature('/0/private/OpenOrders', body, 100))
  })

  it('does not mutate supplied parameters or replace them through Axios transforms', async function () {
    axios.defaults.transformRequest = [() => 'unexpected']
    const params = Object.freeze({ userref: 7 })
    const kraken = new Kraken({ apiKey, apiSecret })

    await kraken.getOpenOrders(params)
    const { data } = request('POST', '/0/private/OpenOrders')
    assert.equal(data, '{"userref":7,"nonce":1700000000000}')
    assert.deepEqual(params, { userref: 7 })
  })

  it('does not expose secrets in request errors', async function () {
    adapter.mock.mockImplementation(async (config) => {
      throw new axios.AxiosError(
        `Failed with ${apiKey}, ${apiSecret}, ${config.headers.get('API-Sign')} and ${config.data}`,
        'ERR_BAD_REQUEST',
        config,
        undefined,
        { status: 400, statusText: 'Bad Request' },
      )
    })
    const kraken = new Kraken({ apiKey, apiSecret })

    await assert.rejects(kraken.addOrder({ pair: 'XBTUSD', secret: 'private-value' }), (error) => {
      assert.equal(error.message, '400 Bad Request')
      assert.equal(error.status, 400)
      assert.equal(error.method, 'POST')
      assert.equal(error.path, '/0/private/AddOrder')
      assert.ok(!error.message.includes(apiKey))
      assert.ok(!error.message.includes(apiSecret))
      assert.ok(!error.message.includes('private-value'))
      return true
    })
  })

  it('rejects Kraken exchange errors with a structured Error', async function () {
    adapter.mock.mockImplementation(async () => ({
      status: 200,
      statusText: 'OK',
      data: { error: ['EAPI:Invalid nonce', 'EGeneral:Permission denied'], result: {} },
    }))
    const kraken = new Kraken({ apiKey, apiSecret })

    await assert.rejects(kraken.getAccountBalance(), {
      name: 'Error',
      message: 'EAPI:Invalid nonce, EGeneral:Permission denied',
      code: 'EAPI:Invalid nonce',
      status: 200,
      method: 'POST',
      path: '/0/private/Balance',
    })
  })

  it('masks proxy credentials in every exposed exchange-error property and debug output', async function (t) {
    const proxyUri = 'socks5://proxy-user:proxy-pass@proxy.example.com:1080'
    const exchangeMessage = `EProxy:authentication failed via ${proxyUri}`
    const previousNamespaces = Debug.disable()
    t.after(() => Debug.enable(previousNamespaces))
    Debug.enable('kraken:rest')
    const log = t.mock.method(Debug, 'log', () => {})
    adapter.mock.mockImplementation(async () => ({
      status: 200,
      statusText: `OK via ${proxyUri}`,
      headers: new AxiosHeaders({ 'retry-after': `10 via ${proxyUri}` }),
      data: { error: [exchangeMessage], result: {} },
    }))
    const kraken = new Kraken({
      apiKey,
      apiSecret,
      socksProxyUri: proxyUri,
    })

    await assert.rejects(kraken.getAccountBalance(), (error) => {
      for (const property of ['message', 'code', 'statusText', 'retryAfter']) {
        assert.match(error[property], /\*\*\*:\*\*\*@proxy\.example\.com:1080/)
      }
      assert.ok(!JSON.stringify(error).includes('proxy-user'))
      assert.ok(!JSON.stringify(error).includes('proxy-pass'))
      return true
    })

    const messages = log.mock.calls
      .map((call) => stripVTControlCharacters(call.arguments.join(' ')))
      .join('\n')
    assert.match(messages, /failed \(%s\) POST \/0\/private\/Balance exchange error/)
    assert.doesNotMatch(messages, /EProxy|proxy-user|proxy-pass/)
  })

  it('masks proxy credentials in every exposed request-error property and debug output', async function (t) {
    const proxyUri = 'socks5://proxy-user:proxy-pass@proxy.example.com:1080'
    const previousNamespaces = Debug.disable()
    t.after(() => Debug.enable(previousNamespaces))
    Debug.enable('kraken:rest')
    const log = t.mock.method(Debug, 'log', () => {})
    adapter.mock.mockImplementation(async (config) => {
      throw new axios.AxiosError(
        `Request failed via ${proxyUri}`,
        `ERR_${proxyUri}`,
        config,
        undefined,
        {
          status: 502,
          statusText: `Bad Gateway via ${proxyUri}`,
          headers: new AxiosHeaders({ 'retry-after': `10 via ${proxyUri}` }),
        },
      )
    })
    const kraken = new Kraken({
      apiKey,
      apiSecret,
      socksProxyUri: proxyUri,
    })

    await assert.rejects(kraken.getAccountBalance(), (error) => {
      for (const property of ['message', 'code', 'statusText', 'retryAfter']) {
        assert.match(error[property], /\*\*\*:\*\*\*@proxy\.example\.com:1080/)
      }
      assert.ok(!JSON.stringify(error).includes('proxy-user'))
      assert.ok(!JSON.stringify(error).includes('proxy-pass'))
      return true
    })

    const messages = log.mock.calls
      .map((call) => stripVTControlCharacters(call.arguments.join(' ')))
      .join('\n')
    assert.match(messages, /failed \(%s\) POST \/0\/private\/Balance HTTP error/)
    assert.doesNotMatch(messages, /ERR_|proxy-user|proxy-pass/)
  })

  it('preserves successful Kraken responses containing only warnings', async function () {
    const exchangeResponse = {
      error: ['WGeneral:Example warning'],
      result: { XXBT: '1.0000000000' },
    }
    adapter.mock.mockImplementation(async () => ({ status: 200, data: exchangeResponse }))

    assert.equal(await new Kraken({ apiKey, apiSecret }).getAccountBalance(), exchangeResponse)
  })

  it('rejects mixed Kraken warnings and exchange errors', async function () {
    adapter.mock.mockImplementation(async () => ({
      status: 200,
      statusText: 'OK',
      data: {
        error: ['WGeneral:Example warning', 'EAPI:Invalid nonce', 'WAPI:Example warning'],
        result: {},
      },
    }))

    await assert.rejects(new Kraken({ apiKey, apiSecret }).getAccountBalance(), {
      message: 'EAPI:Invalid nonce',
      code: 'EAPI:Invalid nonce',
      status: 200,
      method: 'POST',
      path: '/0/private/Balance',
    })
  })

  it('preserves successful Kraken response envelopes without normalization', async function () {
    const exchangeResponse = { error: [], result: { XXBT: '1.0000000000' } }
    adapter.mock.mockImplementation(async () => ({ status: 200, data: exchangeResponse }))
    assert.equal(await new Kraken({ apiKey, apiSecret }).getAccountBalance(), exchangeResponse)
  })

  it('logs request metadata without credentials, signatures or request bodies', async function (t) {
    const previousNamespaces = Debug.disable()
    t.after(() => Debug.enable(previousNamespaces))
    Debug.enable('kraken:rest')
    const log = t.mock.method(Debug, 'log', () => {})
    const kraken = new Kraken({ apiKey, apiSecret })

    await kraken.addOrder({ pair: 'XBTUSD', privateOrderValue: 'do-not-log' })

    const messages = log.mock.calls
      .map((call) => stripVTControlCharacters(call.arguments.join(' ')))
      .join(' ')
    assert.match(messages, /kraken:rest/)
    assert.match(messages, /POST \/0\/private\/AddOrder/)
    assert.doesNotMatch(messages, new RegExp([apiKey, apiSecret, 'do-not-log', 'API-Sign'].join('|')))
  })
})

describe('Nonce generation', function () {
  it('returns a monotonic value when called within the same millisecond', function (t) {
    t.mock.method(Date, 'now', () => 42)
    const generateNonce = createNonceGenerator()
    assert.equal(generateNonce(), 42)
    assert.equal(generateNonce(), 43)
    assert.equal(generateNonce(), 44)
  })
})
