import assert from 'node:assert/strict'
import { describe } from 'node:test'
import { authenticatedIt, createAuthenticatedClient } from './client.js'

describe('Kraken Spot authenticated REST', function () {
  const kraken = createAuthenticatedClient()

  authenticatedIt('returns account balances', async function () {
    const response = await kraken.getAccountBalance()
    assert.deepEqual(response.error, [])
    assert.ok(response.result)
  })

  authenticatedIt('creates a WebSocket token', async function () {
    const response = await kraken.getWebsocketsToken()
    assert.deepEqual(response.error, [])
    assert.equal(typeof response.result.token, 'string')
    assert.ok(response.result.token.length > 0)
  })
})
