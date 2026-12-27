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

function safeErrorProperty(value, credentials, proxyUri) {
  const text = safeText(value, credentials)
  return text === undefined ? undefined : maskProxySecrets(text, proxyUri)
}

function safeErrorPath(path, credentials, proxyUri) {
  const pathname = typeof path === 'string' ? path.split(/[?#]/, 1)[0] : undefined
  return safeErrorProperty(pathname, credentials, proxyUri)
}

function requestFailureCategory(error) {
  return typeof error?.status === 'number' ? 'HTTP error' : 'transport error'
}

function parseJsonBuffer(data) {
  if (!Buffer.isBuffer(data)) return data

  let offset = 0
  if (
    data.length >= 3 &&
    data[0] === 0xef &&
    data[1] === 0xbb &&
    data[2] === 0xbf
  ) {
    offset = 3
  }
  while (
    offset < data.length &&
    (data[offset] === 0x20 || data[offset] === 0x09 ||
      data[offset] === 0x0a || data[offset] === 0x0d)
  ) {
    offset++
  }
  if (data[offset] !== 0x7b) return data

  try {
    return JSON.parse(data.toString('utf8', offset))
  } catch {
    return data
  }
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
  const statusText = safeErrorProperty(response?.statusText, credentials, proxyUri)
  const summary = [status, statusText].filter((value) => value !== undefined).join(' ')
  const responseData = parseJsonBuffer(response?.data)
  const responseMessage = Array.isArray(responseData?.error)
    ? responseData.error.join(', ')
    : responseData?.message
  const detail = status === 401 || status === 403
    ? undefined
    : safeErrorProperty(response ? responseMessage : failure?.message, credentials, proxyUri)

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
    code: safeErrorProperty(failure?.code, credentials, proxyUri),
    status,
    statusText,
    retryAfter: safeErrorProperty(
      response?.headers?.get?.('retry-after'),
      credentials,
      proxyUri,
    ),
    method: safeErrorProperty(method, credentials, proxyUri),
    path: safeErrorPath(path, credentials, proxyUri),
  })
}

function createExchangeError(response, errorEntries, method, path, credentials, proxyUri) {
  const messages = errorEntries
    .filter((entry) => typeof entry === 'string')
    .map((entry) => safeErrorProperty(entry, credentials, proxyUri))
    .filter(Boolean)
  const message = maskProxySecrets(messages.join(', ') || 'Kraken request failed', proxyUri)

  return Object.assign(new Error(message), {
    code: messages[0],
    status: response.status,
    statusText: safeErrorProperty(response.statusText, credentials, proxyUri),
    retryAfter: safeErrorProperty(
      response.headers?.get?.('retry-after'),
      credentials,
      proxyUri,
    ),
    method: safeErrorProperty(method, credentials, proxyUri),
    path: safeErrorPath(path, credentials, proxyUri),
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
  let exchangeError
  debug('%s %s', method, path)

  try {
    const response = await axios({ ...config, maxRedirects: 0 })
    const responseData = parseJsonBuffer(response.data)
    const exchangeErrors = Array.isArray(responseData?.error)
      ? responseData.error.filter((entry) => typeof entry !== 'string' || !entry.startsWith('W'))
      : []
    if (exchangeErrors.length > 0) {
      exchangeError = createExchangeError(
        response,
        exchangeErrors,
        method,
        path,
        credentials,
        proxyUri,
      )
      debug('%s %s failed (%s)', method, path, 'exchange error')
      throw exchangeError
    }

    debug('%s %s completed (%s)', method, path, response.status)
    return response.data
  } catch (error) {
    if (error === exchangeError) throw error
    const requestError = createRequestError(error, method, path, credentials, proxyUri)
    debug('%s %s failed (%s)', method, path, requestFailureCategory(requestError))
    throw requestError
  }
}
