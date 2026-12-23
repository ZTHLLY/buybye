import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { startMcp } from '../../../mcp/index.ts'
import { service } from '../services.ts'

test('one HTTP endpoint serves parallel tools without a stdio fallback', async t => {
  const http = startMcp(0)
  t.after(() => http.close())
  await once(http, 'listening')
  const address = http.address()
  assert.ok(address && typeof address !== 'string')
  const mcp = service(new URL(`http://127.0.0.1:${address.port}/mcp`))
  t.after(() => mcp.close())
  await mcp.start()

  const names = ['ingestion', 'research', 'memory']
  const expected = names.map(name => ({ name, text: `hello world from ${name}-mcp` }))
  assert.deepEqual(mcp.health(), names.map(name => ({ name, status: 'ready' })))
  await Promise.all(Array.from({ length: 12 }, async () => {
    assert.deepEqual(await mcp.hello(), expected)
  }))

  const request = globalThis.fetch
  const mock = t.mock.method(globalThis, 'fetch', (url: URL, init: RequestInit) => {
    if (typeof init.body === 'string' && JSON.parse(init.body).params?.name === 'research_hello') {
      return new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject()))
    }
    return request(url, init)
  })
  assert.deepEqual(await mcp.hello(), [expected[0], { name: 'research', error: 'timeout' }, expected[2]])
  mock.mock.restore()

  http.close()
  http.closeAllConnections()
  assert.deepEqual(await mcp.hello(), names.map(name => ({ name, error: 'tool_error' })))
})
