import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { FakeProvider, OpenRouterProvider, type AttemptLog } from '../llm/index.ts'

const schema = {
  type: 'object', properties: { price: { type: 'number' } },
  required: ['price'], additionalProperties: false,
}
const extract = { text: 'private receipt', images: ['data:image/png;base64,AAAA'], schema }
const chat = { messages: [{ role: 'user' as const, content: 'private question' }] }

function offline(t: TestContext, fetch: typeof globalThis.fetch) {
  const key = process.env.OPENROUTER_API_KEY
  process.env.OPENROUTER_API_KEY = 'secret-test-key'
  t.after(() => {
    if (key === undefined) delete process.env.OPENROUTER_API_KEY
    else process.env.OPENROUTER_API_KEY = key
  })
  t.mock.method(globalThis, 'fetch', fetch)
}

function reply(message: unknown) {
  return Response.json({
    choices: [{ message }],
    usage: { prompt_tokens: 11, completion_tokens: 7, cost: 0.001 },
  })
}

test('fake shares 25 slots across concurrent operations, isolated per case', async () => {
  const outputs = { extract: { price: 12 }, chat: { text: 'yes' } }
  const logs: AttemptLog[] = []
  const provider = new FakeProvider(outputs, { log: entry => logs.push(entry) })
  assert.deepEqual(await provider.extract(extract), outputs.extract)
  const calls = await Promise.allSettled(Array.from({ length: 30 }, () => provider.chat(chat)))
  assert.equal(calls.filter(c => c.status === 'fulfilled').length, 24)
  assert.equal(logs.length, 25)
  await assert.rejects(provider.extract(extract), /case limit/)
  const other = new FakeProvider(outputs, { log() {} })
  assert.deepEqual(await other.chat(chat), outputs.chat)
})

test('OpenRouter sends images and strict schema, logs only metrics, rejects invalid output', async t => {
  const logs: AttemptLog[] = []
  const requests: RequestInit[] = []
  offline(t, async (_, init) => {
    requests.push(init!)
    return reply({ content: requests.length === 1 ? '{"price":12}' : '{"price":"private"}' })
  })
  const provider = new OpenRouterProvider('test/model', { log: entry => logs.push(entry) })
  assert.deepEqual(await provider.extract(extract), { price: 12 })
  const body = JSON.parse(String(requests[0].body))
  assert.equal(new Headers(requests[0].headers).get('authorization'), 'Bearer secret-test-key')
  assert.equal(body.model, 'test/model')
  assert.deepEqual(body.messages[0].content, [
    { type: 'text', text: extract.text }, { type: 'image_url', image_url: { url: extract.images[0] } },
  ])
  assert.equal(body.response_format.type, 'json_schema')
  assert.deepEqual(body.response_format.json_schema.schema, schema)
  assert.equal(body.response_format.json_schema.strict, true)
  await assert.rejects(provider.extract(extract), { message: 'LLM failed' })
  assert.equal(requests.length, 2)
  assert.deepEqual(logs[0], {
    model: 'test/model', operation: 'extract', attempt: 1, status: 'ok',
    elapsedMs: logs[0].elapsedMs, promptTokens: 11, completionTokens: 7, cost: 0.001,
  })
  assert.ok(logs[0].elapsedMs >= 0)
  assert.doesNotMatch(JSON.stringify(logs), /secret|private|base64/)
})

test('transient retry consumes a slot and tool calls round-trip', async t => {
  const bodies: any[] = []
  const tool = { name: 'quote', parameters: schema }
  const tools = [tool]
  const call = { id: 'a', type: 'function', function: { name: 'quote', arguments: '{"price":12}' } }
  offline(t, async (_, init) => {
    bodies.push(JSON.parse(String(init?.body)))
    if (bodies.length === 1) return new Response(null, { status: 503 })
    if (bodies.length === 2) return reply({ content: null, tool_calls: [call] })
    return reply({ content: 'done' })
  })
  const provider = new OpenRouterProvider('test', { limit: 3, log() {} })
  const result = await provider.chat({ ...chat, tools })
  assert.deepEqual(result, { toolCalls: [{ id: 'a', name: 'quote', arguments: { price: 12 } }] })
  assert.ok('toolCalls' in result)
  assert.deepEqual(await provider.chat({ tools, messages: [
    ...chat.messages, { role: 'assistant', toolCalls: result.toolCalls },
    { role: 'tool', toolCallId: result.toolCalls[0].id, content: 'ok' },
  ] }), { text: 'done' })
  for (const body of bodies) assert.deepEqual(body.tools, [{ type: 'function', function: tool }])
  assert.deepEqual(bodies[2].messages[1].tool_calls, [call])
  assert.deepEqual(bodies[2].messages[2], { role: 'tool', tool_call_id: call.id, content: 'ok' })
  await assert.rejects(provider.extract(extract), /case limit/)
  assert.equal(bodies.length, 3)
})

test('timeout aborts fetch and stops after one retry', async t => {
  const signals: AbortSignal[] = []
  offline(t, async (_, init) => {
    signals.push(init!.signal!)
    return new Promise<Response>(() => {})
  })
  const provider = new OpenRouterProvider('test', { timeoutMs: 10, log() {} })
  await assert.rejects(provider.chat(chat), /timeout/)
  assert.equal(signals.length, 2)
  assert.ok(signals.every(signal => signal.aborted))
})

test('permanent errors never retry or expose upstream content', async t => {
  const logs: AttemptLog[] = []
  offline(t, async () => new Response('private error', { status: 401 }))
  const provider = new OpenRouterProvider('test', { log: entry => logs.push(entry) })
  await assert.rejects(provider.chat(chat), { message: 'LLM failed' })
  assert.equal(logs.length, 1)
  assert.doesNotMatch(JSON.stringify(logs), /secret|private/)
})

test('network retries cannot exceed remaining case budget', async t => {
  const logs: AttemptLog[] = []
  offline(t, async () => {
    const cause = Object.assign(new Error('private'), { code: 'ECONNRESET' })
    throw new TypeError('fetch failed', { cause })
  })
  const provider = new OpenRouterProvider('test', { limit: 2, retries: 3, log: entry => logs.push(entry) })
  await assert.rejects(provider.chat(chat), /case limit/)
  assert.deepEqual(logs.map(entry => entry.status), ['transient', 'transient'])
})
