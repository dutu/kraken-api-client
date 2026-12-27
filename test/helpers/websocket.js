import EventEmitter from 'node:events'

export function createSocket(t) {
  const socket = new EventEmitter()
  socket.addEventListener = (event, listener, options) => {
    if (options?.once) socket.once(event, listener)
    else socket.on(event, listener)
  }
  socket.removeEventListener = socket.off
  socket.readyState = 0
  socket.send = t.mock.fn((data) => socket.emit('sent', data))
  socket.close = t.mock.fn(() => {
    socket.readyState = 3
    socket.emit('close', 1000, Buffer.alloc(0))
  })
  socket.terminate = socket.close
  socket.open = () => {
    socket.readyState = 1
    socket.emit('open')
  }
  socket.message = (data) => socket.emit('message', Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)))
  return socket
}

export function mockSocket(t, webSocket) {
  const socket = createSocket(t)
  const createWebSocket = t.mock.fn(() => socket)
  webSocket.updateOptions({ createWebSocket })
  return socket
}

export async function connectAndOpen(webSocket, socket) {
  await webSocket.connect()
  socket.open()
}
