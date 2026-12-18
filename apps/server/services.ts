import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js'

const names = ['ingestion', 'research', 'memory'] as const
type Name = typeof names[number]
const timeout = 5000

export function service(url = new URL('http://127.0.0.1:3001/mcp')) {
  const client = new Client({ name: 'buybye', version: '1.0.0' })
  let status = 'starting'

  async function start() {
    try {
      await client.connect(new StreamableHTTPClientTransport(url), { timeout })
      status = 'ready'
    } catch {
      status = 'startup_failed'
      console.error('[buybye-mcp] startup: startup_failed')
      await client.close()
    }
  }

  async function hello(name: Name) {
    if (status !== 'ready') return { name, error: status }
    function report(error: string) {
      console.error(`[${name}-mcp] hello: ${error}`)
      return { name, error }
    }
    try {
      const result = await client.callTool({ name: `${name}_hello` }, undefined, { timeout })
      const item = Array.isArray(result.content) ? result.content[0] : undefined
      if (!result.isError && item?.type === 'text' && typeof item.text === 'string') return { name, text: item.text }
      return report('tool_error')
    } catch (error) {
      if (error instanceof McpError && error.code === ErrorCode.RequestTimeout) return report('timeout')
      return report('tool_error')
    }
  }

  return {
    start,
    hello: () => Promise.all(names.map(hello)),
    health: () => names.map(name => ({ name, status })),
    close: () => client.close(),
  }
}
