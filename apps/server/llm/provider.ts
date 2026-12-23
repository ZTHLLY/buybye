import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'

type Schema = Record<string, unknown>
export type ExtractInput = { text: string; images?: string[]; schema: Schema }
export type Tool = { name: string; description?: string; parameters: Schema }
export type ToolCall = { id: string; name: string; arguments: Record<string, unknown> }
export type Message =
  | { role: 'system' | 'user' | 'assistant'; content: string }
  | { role: 'assistant'; toolCalls: ToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string }
export type ChatInput = { messages: Message[]; tools?: Tool[] }
export type ChatResult = { text: string } | { toolCalls: ToolCall[] }

export interface LlmProvider {
  extract(input: ExtractInput): Promise<unknown>
  /** Callers must pass the same tools on every tool-calling turn, including tool results. */
  chat(input: ChatInput): Promise<ChatResult>
}

type Usage = { promptTokens?: number; completionTokens?: number; cost?: number }
export type Attempt = { signal: AbortSignal; usage: Usage }
export type AttemptLog = Usage & {
  model: string
  operation: keyof LlmProvider
  attempt: number
  elapsedMs: number
  status: 'ok' | 'timeout' | 'transient' | 'failed'
}
export type Options = {
  limit?: number
  timeoutMs?: number
  retries?: number
  log?: (entry: AttemptLog) => void
}

export class TransientError extends Error {}

// Create one instance per case. Both operations and all retries spend the same budget.
export abstract class CaseProvider implements LlmProvider {
  protected readonly model: string
  private readonly options: Required<Options>
  private used = 0

  constructor(model: string, options: Options = {}) {
    const { limit = 25, timeoutMs = 30_000, retries = 1, log = console.info } = options
    if (![limit, timeoutMs, retries].every(Number.isSafeInteger) ||
        limit < 0 || timeoutMs < 1 || timeoutMs > 2_147_483_647 || retries < 0) {
      throw new Error('Invalid LLM limits')
    }
    this.options = { limit, timeoutMs, retries, log }
    this.model = model
  }

  protected abstract doExtract(input: ExtractInput, ctx: Attempt): Promise<unknown>
  protected abstract doChat(input: ChatInput, ctx: Attempt): Promise<ChatResult>

  extract(input: ExtractInput) {
    return this.run('extract', async ctx => {
      const validator = z.fromJSONSchema(input.schema)
      return validator.parse(await this.doExtract(input, ctx))
    })
  }

  chat(input: ChatInput) {
    return this.run('chat', ctx => this.doChat(input, ctx))
  }

  private async run<T>(operation: keyof LlmProvider, call: (ctx: Attempt) => Promise<T>): Promise<T> {
    const { limit, timeoutMs, retries, log } = this.options
    for (let retry = 0; ; retry++) {
      if (this.used >= limit) throw new Error('LLM case limit reached')
      const attempt = ++this.used
      const start = performance.now()
      const usage: Usage = {}
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      let status: AttemptLog['status'] = 'ok'
      try {
        const signal = controller.signal
        const timeout = new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
        return await Promise.race([call({ signal, usage }), timeout])
      } catch (error) {
        status = controller.signal.aborted ? 'timeout' : error instanceof TransientError ? 'transient' : 'failed'
        if (status === 'failed' || retry >= retries) throw new Error('LLM ' + status)
      } finally {
        clearTimeout(timer)
        log({ model: this.model, operation, attempt, elapsedMs: Math.round(performance.now() - start), status, ...usage })
      }
      if (this.used >= limit) throw new Error('LLM case limit reached')
      await delay(Math.min(100 * 2 ** retry, 2000))
    }
  }
}
