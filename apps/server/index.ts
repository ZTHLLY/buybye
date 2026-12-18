import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { service } from './services.ts'

const mcp = service()
const server = createApi(mcp)

async function handleRequest(
  mcp: ReturnType<typeof service>,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  res.setHeader('Content-Type', 'application/json')

  if (req.method === 'GET' && req.url === '/health') {
    res.end(JSON.stringify(mcp.health()))
  } else if (req.method === 'GET' && req.url === '/api/hello') {
    res.end(JSON.stringify(await mcp.hello()))
  } else {
    res.writeHead(404).end()
  }
}

export function createApi(mcp: ReturnType<typeof service>): Server {
  const listener = handleRequest.bind(null, mcp)
  return createServer(listener)
}

let stopping = false
export async function stop() {
  stopping = true
  server.close()
  server.closeAllConnections()
  await mcp.close()
}

export async function start() {
  await mcp.start()
  if (!stopping) server.listen(3000, '127.0.0.1')
}

if (import.meta.main) {
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  await start()
}
