import Debug from 'debug'
import { ForeverWebSocket } from 'forever-websocket'
import WebSocket from 'ws'

export const publicWebSocketUrl = 'wss://ws.kraken.com/v2'
export const authenticatedWebSocketUrl = 'wss://ws-auth.kraken.com/v2'

const ignoredConnectionOptions = ['createWebSocket', 'createConnection', 'followRedirects']
const defaultPing = { interval: 30000, data: { method: 'ping' } }

const debugPublic = Debug('kraken:ws:pub')
const debugAuthenticated = Debug('kraken:ws:auth')

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function logLifecycle(webSocket, debug) {
  if (!debug.enabled) return
  for (const event of ['open', 'close', 'connectTimeout', 'timeout', 'reconnected']) {
    webSocket.on(event, () => debug(event))
  }
}

function prepareOptions(options, agent) {
  const prepared = { ...options }
  for (const name of ignoredConnectionOptions) delete prepared[name]
  if (prepared.automaticOpen === undefined) delete prepared.automaticOpen
  if (prepared.ping === undefined) prepared.ping = { ...defaultPing, data: { ...defaultPing.data } }
  if (agent) prepared.agent = agent
  return prepared
}

function withAuthenticationToken(data, token) {
  if (!token || !isPlainObject(data) || !isPlainObject(data.params)) return data
  if (Object.hasOwn(data.params, 'token')) return data
  return { ...data, params: { ...data.params, token } }
}

/**
 * Creates a public Kraken v2 WebSocket.
 *
 * @param {Object} [options] - Options forwarded to forever-websocket.
 * @param {Object} [agent] - Shared SOCKS proxy agent.
 * @param {string} [endpoint] - Endpoint used by internal tests.
 * @returns {ForeverWebSocket}
 */
export function createPublicWebSocket(options = {}, agent, endpoint = publicWebSocketUrl) {
  const webSocket = new ForeverWebSocket(endpoint, prepareOptions(options, agent))
  logLifecycle(webSocket, debugPublic)
  return webSocket
}

/**
 * Creates a private Kraken v2 WebSocket. A fresh REST token is obtained for every
 * connection attempt and added to object messages that contain a `params` object.
 *
 * @param {Object} [options] - Options forwarded to forever-websocket.
 * @param {() => Promise<string>} tokenProvider
 * @param {Object} [agent] - Shared SOCKS proxy agent.
 * @param {Object} [transportOptions]
 * @param {(url: string, options: Object) => WebSocket} [transportOptions.createTransport]
 * @param {string} [transportOptions.endpoint]
 * @returns {ForeverWebSocket}
 */
export function createAuthenticatedWebSocket(
  options,
  tokenProvider,
  agent,
  {
    createTransport = (url, socketOptions) => new WebSocket(url, socketOptions),
    endpoint = authenticatedWebSocketUrl,
  } = {},
) {
  const prepared = prepareOptions(options, undefined)
  const {
    automaticOpen,
    reconnect,
    timeout,
    connectTimeout,
    ping,
    ...webSocketOptions
  } = prepared

  const transportTokens = new WeakMap()
  const connectionOptions = { createWebSocket: async () => {
    const token = await tokenProvider()
    const transport = createTransport(endpoint, {
      ...webSocketOptions,
      ...(agent && { agent }),
    })
    transportTokens.set(transport, token)
    return transport
  } }

  if (automaticOpen !== undefined) connectionOptions.automaticOpen = automaticOpen
  if (reconnect !== undefined) connectionOptions.reconnect = reconnect
  if (timeout !== undefined) connectionOptions.timeout = timeout
  if (connectTimeout !== undefined) connectionOptions.connectTimeout = connectTimeout
  if (ping !== undefined) connectionOptions.ping = ping

  const webSocket = new ForeverWebSocket(endpoint, connectionOptions)
  const send = webSocket.send.bind(webSocket)

  webSocket.send = (data) => send(withAuthenticationToken(data, transportTokens.get(webSocket.ws)))
  logLifecycle(webSocket, debugAuthenticated)
  return webSocket
}
