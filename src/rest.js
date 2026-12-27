import { createHash, createHmac } from 'node:crypto'
import axios from 'axios'
import { maskProxySecrets } from './proxy.js'

export const restUrl = 'https://api.kraken.com'

/**
 * Creates a monotonically increasing nonce generator.
 *
 * @returns {() => number}
 */
export function createNonceGenerator() {
  let lastNonce = 0

  return () => {
    const now = Date.now()
    lastNonce = Math.max(now, lastNonce + 1)
    return lastNonce
  }
}

/**
 * Serializes Kraken request parameters as an URL-encoded form body or query.
 *
 * @param {Object} params
 * @returns {string}
 */
export function serializeParameters(params = {}) {
  return Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&')
}

/**
 * Signs a Kraken private REST request.
 *
 * @param {string} secret - Base64-encoded Kraken API secret
 * @param {string} path
 * @param {string} body
 * @param {string|number} nonce
 * @returns {string}
 */
export function signRequest(secret, path, body, nonce) {
  const secretBuffer = Buffer.from(secret, 'base64')
  const nonceHash = createHash('sha256')
    .update(String(nonce) + body)
    .digest('binary')

  return createHmac('sha512', secretBuffer)
    .update(path + nonceHash, 'binary')
    .digest('base64')
}

function safeText(value, credentials) {
  if (typeof value !== 'string') return undefined
  const text = value.trim().replace(/:+$/, '').trimEnd()
  if (!text || /[\r\n]|<[/!a-z][^>]*>|\{\s*"/i.test(text)) return undefined
  if (credentials.some((credential) => credential && text.includes(String(credential)))) return undefined
  if (/\b(?:authorization|api[-_ ]?key|api[-_ ]?sign|signature)\s*[:=]/i.test(text)) return undefined
  if (/https?:\/\/(?:[^/\s?#]*@|\S*[?#])/i.test(text)) return undefined
  return text
}

/**
 * Builds a sanitized Error for an HTTP or transport failure.
 *
 * @param {unknown} failure
 * @param {string} method
 * @param {string} path
 * @param {unknown[]} credentials
 * @param {string} [proxyUri]
 * @returns {Error}
 */
export function createRequestError(failure, method, path, credentials, proxyUri) {
  const response = failure?.response
  const status = typeof response?.status === 'number' ? response.status : undefined
  const statusText = safeText(response?.statusText, credentials)
  const summary = [status, statusText].filter((value) => value !== undefined).join(' ')
  const responseMessage = Array.isArray(response?.data?.error)
    ? response.data.error.join(', ')
    : response?.data?.message
  const detail = status === 401 || status === 403
    ? undefined
    : safeText(response ? responseMessage : failure?.message, credentials)

  let message = summary || detail || 'Request failed'
  if (summary && detail) {
    const lowerDetail = detail.toLowerCase()
    if (lowerDetail.startsWith(summary.toLowerCase() + ':') || (!statusText && detail.startsWith(`${status} `))) {
      message = detail
    } else if (![summary, statusText, status?.toString()].some((part) => part?.toLowerCase() === lowerDetail)) {
      message = `${summary}: ${detail}`
    }
  }

  message = maskProxySecrets(message, proxyUri)
  return Object.assign(new Error(message), {
    code: typeof failure?.code === 'string' ? failure.code : undefined,
    status,
    statusText,
    retryAfter: safeText(response?.headers?.get?.('retry-after'), credentials),
    method,
    path: path.split(/[?#]/, 1)[0],
  })
}

function createExchangeError(response, method, path, credentials, proxyUri) {
  const messages = response.data.error
    .filter((entry) => typeof entry === 'string')
    .map((entry) => safeText(entry, credentials))
    .filter(Boolean)
  const message = maskProxySecrets(messages.join(', ') || 'Kraken request failed', proxyUri)

  return Object.assign(new Error(message), {
    code: messages[0],
    status: response.status,
    statusText: safeText(response.statusText, credentials),
    retryAfter: safeText(response.headers?.get?.('retry-after'), credentials),
    method,
    path,
  })
}

/**
 * Sends an Axios request and preserves a successful Kraken response envelope.
 *
 * @param {Object} config
 * @param {string} path
 * @param {unknown[]} credentials
 * @param {import('debug').Debugger} debug
 * @param {string} [proxyUri]
 * @returns {Promise<any>}
 */
export async function sendRequest(config, path, credentials, debug, proxyUri) {
  const method = String(config.method).toUpperCase()
  debug('%s %s', method, path)

  try {
    const response = await axios({ ...config, maxRedirects: 0 })
    if (Array.isArray(response.data?.error) && response.data.error.length > 0) {
      const error = createExchangeError(response, method, path, credentials, proxyUri)
      debug('%s %s failed (%s)', method, path, error.code || 'exchange error')
      throw error
    }

    debug('%s %s completed (%s)', method, path, response.status)
    return response.data
  } catch (error) {
    if (error?.method === method && error?.path === path) throw error
    const requestError = createRequestError(error, method, path, credentials, proxyUri)
    debug('%s %s failed (%s)', method, path, requestError.status || requestError.code || 'request error')
    throw requestError
  }
}
