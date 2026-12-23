import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { createApi } from '../index.ts'
import { service } from '../services.ts'

test('MCP error bodies stay out of logs and API responses', async t => {
  const upstream = createServer((_, res) => res.writeHead(500).end('SECRET_MARKER'))
  t.after(() => upstream.close())
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const address = upstream.address()
  assert.ok(address && typeof address !== 'string')
  const mcp = service(new URL(`http://127.0.0.1:${address.port}/mcp`))
  t.after(() => mcp.close())
  const logs = t.mock.method(console, 'error', () => {})
  await mcp.start()
  assert.deepEqual(logs.mock.calls.map(call => call.arguments), [['[buybye-mcp] startup: startup_failed']])

  const api = createApi(mcp)
  t.after(() => api.close())
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  const local = api.address()
  assert.ok(local && typeof local !== 'string')
  const url = `http://127.0.0.1:${local.port}`
  const names = ['ingestion', 'research', 'memory']
  assert.deepEqual(await (await fetch(url + '/health')).json(),
    names.map(name => ({ name, status: 'startup_failed' })))
  assert.deepEqual(await (await fetch(url + '/api/hello')).json(),
    names.map(name => ({ name, error: 'startup_failed' })))
})
