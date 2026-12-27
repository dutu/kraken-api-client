import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import KrakenDefault, { Kraken } from 'kraken-api-client'

describe('Package exports', function () {
  it('exports the same Kraken constructor by default and by name', function () {
    assert.equal(KrakenDefault, Kraken)
    assert.ok(new Kraken() instanceof Kraken)
    assert.throws(() => Kraken(), TypeError)
  })

  it('does not expose the removed wrapper properties', function () {
    const kraken = new Kraken()
    assert.equal('rest' in kraken, false)
    assert.equal('ws' in kraken, false)
    assert.equal('agent' in kraken, false)
    assert.equal('orderbook' in kraken, false)
  })
})
