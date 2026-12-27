import { SocksProxyAgent } from 'socks-proxy-agent'

/**
 * SOCKS URL protocols accepted by `socksProxyUri`.
 *
 * `socks:`, `socks4a:` and `socks5h:` let the proxy resolve the destination hostname.
 * `socks4:` and `socks5:` resolve it locally first.
 */
export const SUPPORTED_SOCKS_PROTOCOLS = ['socks:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:']

const CREDENTIALS_PATTERN = /(\/\/)([^/?#\s]+)@/g
const WELL_FORMED_PROXY_URI = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//

/**
 * Removes username and password from a proxy URI.
 *
 * @param {unknown} uri
 * @returns {string}
 */
export function maskProxyUri(uri) {
  if (typeof uri !== 'string') return String(uri)
  if (WELL_FORMED_PROXY_URI.test(uri)) {
    return uri.replace(CREDENTIALS_PATTERN, '$1***:***@')
  }

  const atSign = uri.lastIndexOf('@')
  return atSign === -1 ? uri : `***:***${uri.slice(atSign)}`
}

function userinfoOf(uri) {
  if (typeof uri !== 'string') return undefined

  const authorityStart = uri.indexOf('//') + 2
  if (authorityStart === 1) return undefined

  let authorityEnd = uri.length
  for (const terminator of ['/', '?', '#']) {
    const index = uri.indexOf(terminator, authorityStart)
    if (index !== -1 && index < authorityEnd) authorityEnd = index
  }

  const atSign = uri.lastIndexOf('@', authorityEnd - 1)
  return atSign > authorityStart ? uri.slice(authorityStart, atSign) : undefined
}

/**
 * Removes proxy credentials and the configured URI from diagnostic text.
 *
 * @param {unknown} message
 * @param {string} [proxyUri]
 * @returns {string}
 */
export function maskProxySecrets(message, proxyUri) {
  let sanitized = typeof message === 'string' ? message : String(message)
  sanitized = sanitized.replace(CREDENTIALS_PATTERN, '$1***:***@')

  if (typeof proxyUri === 'string' && proxyUri.length > 0) {
    sanitized = sanitized.split(proxyUri).join(maskProxyUri(proxyUri))
    const userinfo = userinfoOf(proxyUri)
    if (userinfo) sanitized = sanitized.split(userinfo).join('***:***')
  }

  return sanitized
}

/**
 * Validates a SOCKS proxy URI and returns its parsed connection components.
 *
 * @param {unknown} uri
 * @returns {{protocol: string, host: string, port: number}}
 */
export function parseSocksProxyUri(uri) {
  const fail = (reason) => {
    throw new Error(`Invalid socksProxyUri ${JSON.stringify(maskProxyUri(uri))}: ${reason}`)
  }

  if (typeof uri !== 'string' || uri.trim() === '') {
    fail('a non-empty string is required.')
  }

  let parsed
  try {
    parsed = new URL(uri)
  } catch {
    fail(`it is not a valid URL. Expected one of ${SUPPORTED_SOCKS_PROTOCOLS.join(', ')}.`)
  }

  if (!SUPPORTED_SOCKS_PROTOCOLS.includes(parsed.protocol)) {
    fail(`unsupported scheme "${parsed.protocol}". Expected one of ${SUPPORTED_SOCKS_PROTOCOLS.join(', ')}.`)
  }
  if (!parsed.hostname) fail('a host is required.')
  if (!parsed.port) fail('an explicit port is required (e.g. socks5://host:1080).')

  const port = Number.parseInt(parsed.port, 10)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    fail('the port must be an integer between 1 and 65535.')
  }

  return { protocol: parsed.protocol, host: parsed.hostname, port }
}

/**
 * Creates a keep-alive SOCKS agent for REST requests and WebSocket upgrades.
 *
 * @param {string} uri
 * @returns {SocksProxyAgent}
 */
export function createSocksAgent(uri) {
  parseSocksProxyUri(uri)
  try {
    return new SocksProxyAgent(uri, { keepAlive: true })
  } catch (error) {
    throw new Error(
      `Invalid socksProxyUri ${JSON.stringify(maskProxyUri(uri))}: ${maskProxySecrets(error.message, uri)}`,
    )
  }
}
