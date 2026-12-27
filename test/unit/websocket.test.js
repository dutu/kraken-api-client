import assert from 'node:assert/strict'
import https from 'node:https'
import { describe, it } from 'node:test'
import { scheduler } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import Debug from 'debug'
import { ForeverWebSocket } from 'forever-websocket'
import Kraken from 'kraken-api-client'
import {
  authenticatedWebSocketUrl,
  createAuthenticatedWebSocket,
  publicWebSocketUrl,
} from '../../src/websocket.js'
import { connectAndOpen, createSocket, mockSocket } from '../helpers/websocket.js'

describe('WebSocket initialization', function () {
  it('opens both factories by default and uses the fixed Kraken endpoints', function (t) {
    const connect = t.mock.method(ForeverWebSocket.prototype, 'connect', () => {})
    const kraken = new Kraken({ apiKey: 'test-key', apiSecret: 'c2VjcmV0' })

    const publicWebSocket = kraken.newPublicWebSocket()
    const authenticatedWebSocket = kraken.newAuthenticatedWebSocket()

    assert.equal(connect.mock.callCount(), 2)
    assert.equal(publicWebSocket.url, publicWebSocketUrl)
    assert.equal(authenticatedWebSocket.url, authenticatedWebSocketUrl)
  })

  it('requires complete credentials only for authenticated WebSockets', function () {
    for (const options of [{}, { apiKey: 'only-key' }, { apiSecret: 'only-secret' }]) {
      const kraken = new Kraken(options)
      assert.throws(() => kraken.newAuthenticatedWebSocket({ automaticOpen: false }), {
        message: 'Authentication requires apiKey and apiSecret',
      })
      assert.equal(kraken.newPublicWebSocket({ automaticOpen: false }).url, publicWebSocketUrl)
    }
  })

  it('forwards ws options while fixing the endpoint and ignoring transport overrides', async function (t) {
    const request = t.mock.method(https, 'request', () => {
      throw new Error('Stop before opening a network connection')
    })
    const factory = t.mock.fn()
    const webSocket = new Kraken().newPublicWebSocket({
      automaticOpen: false,
      reconnect: null,
      handshakeTimeout: 2500,
      createWebSocket: factory,
      createConnection: factory,
      followRedirects: true,
    })

    await webSocket.connect()
    const [options] = request.mock.calls[0].arguments
    assert.equal(factory.mock.callCount(), 0)
    assert.equal(options.host, 'ws.kraken.com')
    assert.equal(options.path, '/v2')
    assert.equal(options.timeout, 2500)
    assert.equal(options.followRedirects, false)
  })

  it('uses Kraken JSON ping every 30 seconds and disables it with ping: null', async function (t) {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })

    const webSocket = new Kraken().newPublicWebSocket({ automaticOpen: false, reconnect: null })
    const socket = mockSocket(t, webSocket)
    await connectAndOpen(webSocket, socket)
    t.mock.timers.tick(29999)
    assert.equal(socket.send.mock.callCount(), 0)
    t.mock.timers.tick(1)
    assert.equal(socket.send.mock.callCount(), 1)
    assert.deepEqual(JSON.parse(socket.send.mock.calls[0].arguments[0]), { method: 'ping' })
    webSocket.close()

    const noPing = new Kraken().newPublicWebSocket({
      automaticOpen: false,
      reconnect: null,
      ping: null,
    })
    const noPingSocket = mockSocket(t, noPing)
    await connectAndOpen(noPing, noPingSocket)
    t.mock.timers.tick(60000)
    assert.equal(noPingSocket.send.mock.callCount(), 0)
    noPing.close()
  })
})

describe('Authenticated WebSocket tokens', function () {
  it('requests a fresh token for each connection and injects it without mutating messages', async function (t) {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const first = createSocket(t)
    const second = createSocket(t)
    const sockets = [first, second]
    const provider = t.mock.fn(async () => `token-${provider.mock.callCount()}`)
    const agent = {}
    const createTransport = t.mock.fn((url, options) => {
      assert.equal(url, authenticatedWebSocketUrl)
      assert.equal(options.agent, agent)
      return sockets.shift()
    })
    const webSocket = createAuthenticatedWebSocket(
      { automaticOpen: false, reconnect: { initialDelay: 100, randomizeDelay: false } },
      provider,
      agent,
      { createTransport },
    )

    await webSocket.connect()
    first.open()
    const message = { method: 'subscribe', params: { channel: 'balances' } }
    webSocket.send(message)
    assert.deepEqual(JSON.parse(first.send.mock.calls[0].arguments[0]), {
      method: 'subscribe',
      params: { channel: 'balances', token: 'token-0' },
    })
    assert.deepEqual(message, { method: 'subscribe', params: { channel: 'balances' } })

    first.close()
    t.mock.timers.tick(100)
    await scheduler.yield()
    second.open()
    webSocket.send({ method: 'subscribe', params: { channel: 'executions' } })

    assert.equal(provider.mock.callCount(), 2)
    assert.equal(createTransport.mock.callCount(), 2)
    assert.deepEqual(JSON.parse(second.send.mock.calls[0].arguments[0]), {
      method: 'subscribe',
      params: { channel: 'executions', token: 'token-1' },
    })
    webSocket.close()
  })

  it('preserves an explicitly supplied token and messages without params', async function (t) {
    const socket = createSocket(t)
    let token = 'generated'
    const webSocket = createAuthenticatedWebSocket(
      { automaticOpen: false, reconnect: null, ping: null },
      async () => token,
      undefined,
      { createTransport: () => socket },
    )
    await connectAndOpen(webSocket, socket)

    webSocket.send({ method: 'subscribe', params: { channel: 'balances', token: 'explicit' } })
    webSocket.send({ method: 'ping' })
    token = 'changed'

    assert.deepEqual(JSON.parse(socket.send.mock.calls[0].arguments[0]).params.token, 'explicit')
    assert.deepEqual(JSON.parse(socket.send.mock.calls[1].arguments[0]), { method: 'ping' })
    webSocket.close()
  })

  it('keeps tokens scoped to their transport after an abandoned token request completes', async function (t) {
    const active = createSocket(t)
    const stale = createSocket(t)
    const transports = [active, stale]
    const tokens = []
    const tokenProvider = t.mock.fn(() => new Promise((resolve) => tokens.push(resolve)))
    const createTransport = t.mock.fn(() => transports.shift())
    const webSocket = createAuthenticatedWebSocket(
      { automaticOpen: false, reconnect: null, ping: null },
      tokenProvider,
      undefined,
      { createTransport },
    )

    const abandonedConnect = webSocket.connect()
    assert.equal(tokens.length, 1)
    webSocket.close()
    await abandonedConnect

    const currentConnect = webSocket.connect()
    assert.equal(tokens.length, 2)
    tokens[1]('current-token')
    await currentConnect
    active.open()

    tokens[0]('stale-token')
    await scheduler.yield()
    assert.equal(createTransport.mock.callCount(), 2)
    assert.equal(stale.terminate.mock.callCount(), 1)

    webSocket.send({ method: 'subscribe', params: { channel: 'balances' } })
    assert.deepEqual(JSON.parse(active.send.mock.calls[0].arguments[0]), {
      method: 'subscribe',
      params: { channel: 'balances', token: 'current-token' },
    })
    webSocket.close()
  })

  it('propagates token-request failures as socket errors', async function (t) {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const webSocket = createAuthenticatedWebSocket(
      { automaticOpen: false, reconnect: null },
      async () => { throw new Error('token request failed') },
      undefined,
      { createTransport: () => assert.fail('transport must not be created') },
    )
    const error = t.mock.fn()
    webSocket.on('error', error)

    await webSocket.connect()
    assert.equal(error.mock.callCount(), 1)
    assert.equal(error.mock.calls[0].arguments[0].message, 'token request failed')
  })

  it('logs lifecycle events without tokens or message payloads', async function (t) {
    const previousNamespaces = Debug.disable()
    t.after(() => Debug.enable(previousNamespaces))
    Debug.enable('kraken:ws:*')
    const log = t.mock.method(Debug, 'log', () => {})
    const socket = createSocket(t)
    const webSocket = createAuthenticatedWebSocket(
      { automaticOpen: false, reconnect: null, ping: null },
      async () => 'sensitive-token',
      undefined,
      { createTransport: () => socket },
    )

    await webSocket.connect()
    socket.open()
    webSocket.send({ method: 'subscribe', params: { channel: 'balances' } })
    socket.close()

    const messages = log.mock.calls
      .map((call) => stripVTControlCharacters(call.arguments.join(' ')))
      .join(' ')
    assert.match(messages, /kraken:ws:auth open/)
    assert.match(messages, /kraken:ws:auth close/)
    assert.doesNotMatch(messages, /sensitive-token|balances|subscribe/)
  })
})
