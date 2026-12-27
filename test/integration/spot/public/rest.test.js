import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import Kraken from 'kraken-api-client'

describe('Kraken Spot public REST', function () {
  const kraken = new Kraken()

  it('returns server time', async function () {
    const response = await kraken.getServerTime()
    assert.deepEqual(response.error, [])
    assert.ok(response.result)
  })

  it('returns system status', async function () {
    const response = await kraken.getSystemStatus()
    assert.deepEqual(response.error, [])
    assert.ok(['online', 'maintenance', 'cancel_only', 'post_only'].includes(response.result.status))
  })

  it('returns public order book data', async function () {
    const response = await kraken.getOrderBook({ pair: 'XBTUSD', count: 5 })
    assert.deepEqual(response.error, [])
    assert.equal(Object.keys(response.result).length, 1)
  })
})
