import crypto from 'node:crypto'
import http from 'node:http'

const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

export async function startHttpTarget(handler) {
  const state = { requests: [], tcpConnections: 0 }
  const sockets = new Set()

  const server = http.createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      state.requests.push({ method: request.method, url: request.url, headers: request.headers, body })
      if (handler) {
        handler(request, response)
        return
      }
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ error: [], result: { status: 'online', token: 'test-token' } }))
    })
  })
  server.on('connection', (socket) => {
    state.tcpConnections++
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port

  return {
    port,
    state,
    httpUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      sockets.forEach((socket) => socket.destroy())
      sockets.clear()
      server.close(resolve)
    }),
  }
}

export async function startWebSocketTarget() {
  const state = { upgrades: [] }
  const sockets = new Set()

  const server = http.createServer()
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  server.on('upgrade', (request, socket) => {
    state.upgrades.push({ url: request.url, headers: request.headers })
    const accept = crypto
      .createHash('sha1')
      .update(request.headers['sec-websocket-key'] + WEBSOCKET_GUID)
      .digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port

  return {
    port,
    state,
    wsUrl: `ws://127.0.0.1:${port}/v2`,
    close: () => new Promise((resolve) => {
      sockets.forEach((socket) => socket.destroy())
      sockets.clear()
      server.close(resolve)
    }),
  }
}

export async function reserveClosedPort() {
  const server = http.createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return port
}
