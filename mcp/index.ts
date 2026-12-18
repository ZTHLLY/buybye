import { createServer } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import * as ingestion from './ingestion/index.ts'
import * as research from './research/index.ts'
import * as memory from './memory/index.ts'

export function startMcp(port = 3001) {
  const http = createServer(async (req, res) => {
    if (req.headers.host !== `127.0.0.1:${req.socket.localPort}`) return res.writeHead(403).end()
    if (req.url !== '/mcp') return res.writeHead(404).end()
    if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end()

    // Stateless transports and their servers are scoped to one request.
    const server = new McpServer({ name: 'buybye-mcp', version: '1.0.0' })
    server.registerTool('ingestion_hello', {}, ingestion.hello)
    server.registerTool('research_hello', {}, research.hello)
    server.registerTool('memory_hello', {}, memory.hello)

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    res.once('close', () => void server.close())
    try {
      await server.connect(transport)
      await transport.handleRequest(req, res)
    } catch {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    }
  })
  return http.listen(port, '127.0.0.1', () => port && console.log(`MCP: http://127.0.0.1:${port}/mcp`))
}

if (import.meta.main) {
  const http = startMcp()
  function shutdown() {
    http.close()
    http.closeAllConnections()
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}
