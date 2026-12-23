import { z } from 'zod'
import {
  CaseProvider, TransientError, type Attempt, type ChatInput, type ChatResult,
  type ExtractInput, type Message, type ToolCall,
} from './provider.ts'

const endpoint = 'https://openrouter.ai/api/v1/chat/completions'
const transientCodes = new Set([408, 429, 500, 502, 503, 504])
const transientNetwork = new Set([
  'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
])
const usageSchema = z.object({
  prompt_tokens: z.number().nullish(),
  completion_tokens: z.number().nullish(),
  cost: z.number().nullish(),
})
const messageSchema = z.object({
  content: z.string().nullish(),
  tool_calls: z.array(z.object({
    id: z.string(),
    function: z.object({ name: z.string(), arguments: z.string() }),
  })).nullish(),
})

function encodeMessage(message: Message) {
  if (message.role === 'tool') {
    return { role: 'tool', tool_call_id: message.toolCallId, content: message.content }
  }
  if ('toolCalls' in message) {
    return {
      role: 'assistant', content: null,
      tool_calls: message.toolCalls.map(call => ({
        id: call.id, type: 'function',
        function: { name: call.name, arguments: JSON.stringify(call.arguments) },
      })),
    }
  }
  return message
}

function decodeCall(call: { id: string; function: { name: string; arguments: string } }): ToolCall {
  const args = call.function.arguments
  return {
    id: call.id,
    name: call.function.name,
    arguments: z.record(z.string(), z.unknown()).parse(args.trim() ? JSON.parse(args) : {}),
  }
}

async function request(body: string, signal: AbortSignal) {
  const key = process.env.OPENROUTER_API_KEY
  if (!key) throw new Error('Missing OPENROUTER_API_KEY')
  const response = await fetch(endpoint, {
    method: 'POST', signal, body,
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
  })
  if (!response.ok) {
    await response.body?.cancel()
    if (transientCodes.has(response.status)) throw new TransientError()
    throw new Error('OpenRouter request failed')
  }
  return response.json()
}

async function complete(body: string, ctx: Attempt) {
  let data
  try {
    data = await request(body, ctx.signal)
  } catch (error) {
    const cause = error instanceof TypeError ? error.cause : error
    if (cause instanceof Error && 'code' in cause && transientNetwork.has(String(cause.code))) {
      throw new TransientError()
    }
    throw error
  }
  const usage = usageSchema.safeParse(data?.usage)
  if (usage.success) {
    ctx.usage.promptTokens = usage.data.prompt_tokens ?? undefined
    ctx.usage.completionTokens = usage.data.completion_tokens ?? undefined
    ctx.usage.cost = usage.data.cost ?? undefined
  }
  const choice = data?.choices?.[0]
  const error = data?.error ?? choice?.error
  if (error && transientCodes.has(error.code)) throw new TransientError()
  if (error || !choice || ['error', 'length', 'content_filter'].includes(choice.finish_reason)) {
    throw new Error('Incomplete OpenRouter response')
  }
  return messageSchema.parse(choice.message)
}

export class OpenRouterProvider extends CaseProvider {
  protected async doExtract({ text, images = [], schema }: ExtractInput, ctx: Attempt) {
    const content = [
      { type: 'text', text },
      ...images.map(url => ({ type: 'image_url', image_url: { url } })),
    ]
    const message = await complete(JSON.stringify({
      model: this.model,
      messages: [{ role: 'user', content }],
      provider: { require_parameters: true },
      response_format: { type: 'json_schema', json_schema: { name: 'extraction', strict: true, schema } },
    }), ctx)
    if (!message.content) throw new Error('Missing extraction')
    return JSON.parse(message.content)
  }

  protected async doChat({ messages, tools }: ChatInput, ctx: Attempt): Promise<ChatResult> {
    const message = await complete(JSON.stringify({
      model: this.model,
      messages: messages.map(encodeMessage),
      tools: tools?.map(tool => ({ type: 'function', function: tool })),
    }), ctx)
    if (message.tool_calls?.length) return { toolCalls: message.tool_calls.map(decodeCall) }
    if (message.content == null) throw new Error('Missing chat content')
    return { text: message.content }
  }
}
