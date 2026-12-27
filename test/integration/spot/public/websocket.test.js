import assert from 'node:assert/strict'
import { on } from 'node:events'
import { it } from 'node:test'
import Kraken from 'kraken-api-client'

it('subscribes to a public ticker channel', async function () {
  const webSocket = new Kraken().newPublicWebSocket({
    automaticOpen: false,
    reconnect: null,
    ping: null,
  })
  const messages = on(webSocket, 'message')

  try {
    const opened = Promise.withResolvers()
    webSocket.once('open', opened.resolve)
    await webSocket.connect()
    await opened.promise

    webSocket.send({
      method: 'subscribe',
      params: { channel: 'ticker', symbol: ['BTC/USD'] },
    })

    for await (const [data] of messages) {
      const message = JSON.parse(data.toString())
      if (message.method === 'subscribe' && message.result?.channel === 'ticker') {
        assert.equal(message.success, true)
        assert.equal(message.result.symbol, 'BTC/USD')
        return
      }
    }
  } finally {
    await messages.return()
    webSocket.close()
  }
})
