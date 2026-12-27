import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import axios from 'axios'
import Kraken from 'kraken-api-client'
import { createSocksAgent } from '../../src/proxy.js'
import { sendRequest } from '../../src/rest.js'
import {
  createAuthenticatedWebSocket,
  createPublicWebSocket,
} from '../../src/websocket.js'
import { reserveClosedPort, startHttpTarget, startWebSocketTarget } from '../helpers/servers.js'
import { Socks5Proxy } from '../helpers/socks5Proxy.js'

const credentials = {
  apiKey: 'test-key',
  apiSecret: Buffer.from('test-secret').toString('base64'),
}
const debug = () => {}

function routeKrakenRestTo(t, targetUrl) {
  const originalAdapter = axios.defaults.adapter
  const httpAdapter = axios.getAdapter('http')
  axios.defaults.adapter = (config) => httpAdapter({
    ...config,
    url: new URL(config.url).pathname,
    baseURL: targetUrl,
  })
  t.after(() => { axios.defaults.adapter = originalAdapter })
}

function waitForEvent(webSocket, event, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error(`Timed out waiting for WebSocket ${event}`))
    }, timeoutMs)
    const onEvent = (...args) => {
      cleanup()
      resolve(args)
    }
    const cleanup = () => {
      clearTimeout(timer)
      webSocket.off(event, onEvent)
    }
    webSocket.once(event, onEvent)
  })
}

describe('SOCKS proxy routing', function () {
  it('routes REST requests through the configured proxy and preserves keep-alive', async function (t) {
    const proxy = await new Socks5Proxy().listen()
    const target = await startHttpTarget()
    const kraken = new Kraken({ socksProxyUri: proxy.uri() })
    routeKrakenRestTo(t, target.httpUrl)

    try {
      await kraken.getSystemStatus()
      await kraken.getSystemStatus()

      assert.equal(target.state.requests.length, 2)
      assert.equal(target.state.tcpConnections, 1)
      assert.deepEqual(proxy.connections, [{
        version: 5,
        command: 1,
        addressType: 1,
        host: '127.0.0.1',
        port: target.port,
      }])
    } finally {
      await target.close()
      await proxy.close()
    }
  })

  it('keeps authentication headers intact through the proxy', async function (t) {
    const proxy = await new Socks5Proxy().listen()
    const target = await startHttpTarget()
    const kraken = new Kraken({ ...credentials, socksProxyUri: proxy.uri() })
    routeKrakenRestTo(t, target.httpUrl)

    try {
      const response = await kraken.getWebsocketsToken()
      assert.equal(response.result.token, 'test-token')
      assert.equal(target.state.requests[0].headers['api-key'], credentials.apiKey)
      assert.equal(typeof target.state.requests[0].headers['api-sign'], 'string')
      assert.equal(target.state.requests[0].headers['content-type'], 'application/x-www-form-urlencoded')
    } finally {
      await target.close()
      await proxy.close()
    }
  })

  it('routes public WebSocket upgrades through the proxy', async function () {
    const proxy = await new Socks5Proxy().listen()
    const target = await startWebSocketTarget()
    const agent = createSocksAgent(proxy.uri())
    const webSocket = createPublicWebSocket(
      { automaticOpen: false, reconnect: null },
      agent,
      target.wsUrl,
    )

    try {
      const opened = waitForEvent(webSocket, 'open')
      await webSocket.connect()
      await opened
      assert.equal(target.state.upgrades.length, 1)
      assert.deepEqual(proxy.connections, [{
        version: 5,
        command: 1,
        addressType: 1,
        host: '127.0.0.1',
        port: target.port,
      }])
    } finally {
      webSocket.close()
      await target.close()
      await proxy.close()
    }
  })

  it('routes token requests and authenticated WebSocket upgrades through one proxy', async function (t) {
    const proxy = await new Socks5Proxy().listen()
    const restTarget = await startHttpTarget()
    const wsTarget = await startWebSocketTarget()
    const agent = createSocksAgent(proxy.uri())

    try {
      const tokenResponse = await sendRequest({
        method: 'POST',
        url: restTarget.httpUrl + '/0/private/GetWebSocketsToken',
        data: 'nonce=1',
        httpAgent: agent,
        proxy: false,
      }, '/0/private/GetWebSocketsToken', [], debug)
      assert.equal(tokenResponse.result.token, 'test-token')

      const webSocket = createAuthenticatedWebSocket(
        { automaticOpen: false, reconnect: null, ping: null },
        async () => tokenResponse.result.token,
        agent,
        { endpoint: wsTarget.wsUrl },
      )
      const opened = waitForEvent(webSocket, 'open')
      await webSocket.connect()
      await opened
      assert.equal(wsTarget.state.upgrades.length, 1)
      assert.deepEqual(proxy.connections, [
        { version: 5, command: 1, addressType: 1, host: '127.0.0.1', port: restTarget.port },
        { version: 5, command: 1, addressType: 1, host: '127.0.0.1', port: wsTarget.port },
      ])
      webSocket.close()
    } finally {
      await restTarget.close()
      await wsTarget.close()
      await proxy.close()
    }
  })

  it('fails without a direct fallback when the proxy is unreachable', async function (t) {
    const closedPort = await reserveClosedPort()
    const target = await startHttpTarget()
    const wsTarget = await startWebSocketTarget()
    const socksProxyUri = `socks5://127.0.0.1:${closedPort}`
    const kraken = new Kraken({ ...credentials, socksProxyUri })
    routeKrakenRestTo(t, target.httpUrl)

    try {
      await assert.rejects(kraken.getSystemStatus())

      const webSocket = createPublicWebSocket(
        { automaticOpen: false, reconnect: null },
        createSocksAgent(socksProxyUri),
        wsTarget.wsUrl,
      )
      const errored = waitForEvent(webSocket, 'error')
      await webSocket.connect()
      await errored
      webSocket.close()

      assert.equal(target.state.tcpConnections, 0)
      assert.equal(target.state.requests.length, 0)
      assert.equal(wsTarget.state.upgrades.length, 0)
    } finally {
      await target.close()
      await wsTarget.close()
    }
  })

  it('supplies complete credentials to an authenticated proxy', async function (t) {
    const proxy = await new Socks5Proxy({
      auth: { username: 'proxy-user', password: 'pa@ss' },
    }).listen()
    const target = await startHttpTarget()
    const kraken = new Kraken({ socksProxyUri: proxy.uri() })
    routeKrakenRestTo(t, target.httpUrl)

    try {
      await kraken.getSystemStatus()
      assert.deepEqual(proxy.authentications, [{ username: 'proxy-user', ok: true }])
    } finally {
      await target.close()
      await proxy.close()
    }
  })

  it('delegates DNS to socks5h while socks5 resolves locally', async function () {
    const proxy = await new Socks5Proxy({ failConnects: true }).listen()
    const url = 'http://does-not-exist.invalid:8080/0/public/SystemStatus'

    try {
      await assert.rejects(sendRequest({
        method: 'GET',
        url,
        httpAgent: createSocksAgent(proxy.uri('socks5h')),
        proxy: false,
      }, '/0/public/SystemStatus', [], debug))
      await assert.rejects(sendRequest({
        method: 'GET',
        url,
        httpAgent: createSocksAgent(proxy.uri('socks5')),
        proxy: false,
      }, '/0/public/SystemStatus', [], debug))

      assert.deepEqual(proxy.connections, [{
        version: 5,
        command: 1,
        addressType: 3,
        host: 'does-not-exist.invalid',
        port: 8080,
      }])
    } finally {
      await proxy.close()
    }
  })

  it('masks proxy credentials in request errors', async function (t) {
    const originalAdapter = axios.defaults.adapter
    axios.defaults.adapter = async () => {
      throw new Error('proxy authentication failed for user:pa@ss@127.0.0.1')
    }
    t.after(() => { axios.defaults.adapter = originalAdapter })
    const kraken = new Kraken({
      socksProxyUri: 'socks5://user:pa@ss@127.0.0.1:1080',
    })

    await assert.rejects(kraken.getSystemStatus(), (error) => {
      assert.ok(!error.message.includes('pa@ss'))
      assert.ok(!error.message.includes('ss@127.0.0.1'))
      return true
    })
  })
})
