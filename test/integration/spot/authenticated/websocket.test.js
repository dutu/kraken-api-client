import assert from 'node:assert/strict'
import { on } from 'node:events'
import { authenticatedIt, createAuthenticatedClient } from './client.js'

authenticatedIt('subscribes to the balances channel with a fresh token', async function () {
  const webSocket = createAuthenticatedClient().newAuthenticatedWebSocket({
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
      params: { channel: 'balances', snapshot: true },
    })

    for await (const [data] of messages) {
      const message = JSON.parse(data.toString())
      if (message.method === 'subscribe' && message.result?.channel === 'balances') {
        assert.equal(message.success, true)
        return
      }
    }
  } finally {
    await messages.return()
    webSocket.close()
  }
})
