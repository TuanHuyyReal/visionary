import { afterEach, describe, expect, it } from 'vitest'
import type { Provider, StreamEvent } from '@shared/types'
import { AppException } from '@shared/errors'
import { AIOrchestrator } from '../../electron/main/ai/AIOrchestrator'
import { PromptBuilder } from '../../electron/main/ai/PromptBuilder'
import type {
  AIProvider,
  StreamHandlers,
  VisionRequest,
  VisionResponse
} from '../../electron/main/ai/types'
import { Logger } from '../../electron/main/logging/Logger'
import { DEFAULT_SETTINGS } from '../../electron/main/settings/SettingsService'
import { fakeScreenshot, makeEnv, type TestEnv } from './helpers'

interface Call {
  attempt: number
  request: VisionRequest
  chunk: (text: string) => void
  signal: AbortSignal
}

class ScriptedProvider implements AIProvider {
  calls: VisionRequest[] = []
  private readonly controllers = new Map<string, AbortController>()
  constructor(
    readonly id: Provider,
    private readonly script: (call: Call) => Promise<string>
  ) {}
  async stream(request: VisionRequest, handlers: StreamHandlers): Promise<VisionResponse> {
    const attempt = this.calls.push(request)
    const controller = new AbortController()
    this.controllers.set(request.requestId, controller)
    try {
      const content = await this.script({
        attempt,
        request,
        chunk: handlers.onChunk,
        signal: controller.signal
      })
      return {
        content,
        provider: this.id,
        model: request.model.model,
        usage: { inputTokens: 10, outputTokens: 5 },
        metadata: { requestId: request.requestId, latencyMs: 1, finishReason: 'stop' }
      }
    } finally {
      this.controllers.delete(request.requestId)
    }
  }
  analyze(request: VisionRequest) {
    return this.stream(request, { onChunk: () => {} })
  }
  cancel(requestId: string): void {
    this.controllers.get(requestId)?.abort()
  }
  async testConnection(): Promise<void> {}
}

const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () =>
      reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    )
  )
const answer = (text: string) => async (c: Call) => {
  for (const part of text.split(' ')) c.chunk(part + ' ')
  return text
    .split(' ')
    .map((p) => p + ' ')
    .join('')
}
const httpError = (status: number, message: string) => Object.assign(new Error(message), { status })

let env: TestEnv
afterEach(() => env?.cleanup())

function setup(
  providers: { openai?: ScriptedProvider; gemini?: ScriptedProvider },
  options: { keys?: Provider[]; idleTimeoutMs?: number; maxRetries?: number } = {}
) {
  env = makeEnv()
  const events: StreamEvent[] = []
  const openai = providers.openai ?? new ScriptedProvider('openai', answer('openai answer'))
  const gemini = providers.gemini ?? new ScriptedProvider('gemini', answer('gemini answer'))
  const keys = new Set<Provider>(options.keys ?? ['openai', 'gemini'])
  const orchestrator = new AIOrchestrator({
    providers: { openai, gemini },
    sessions: env.account.sessionStore,
    messages: env.account.messageStore,
    attachments: env.account.attachmentStore,
    attachmentService: env.attachmentService,
    drafts: env.sessionService,
    settings: {
      get: () => ({ ...DEFAULT_SETTINGS, openaiModel: 'oa-model', geminiModel: 'gem-model' })
    },
    hasKey: (p) => keys.has(p),
    promptBuilder: new PromptBuilder(),
    logger: new Logger(null, false),
    sleep: async () => {},
    ...(options.idleTimeoutMs !== undefined ? { idleTimeoutMs: options.idleTimeoutMs } : {}),
    ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {})
  })
  const emit = (e: StreamEvent) => events.push(e)
  const finished = (n: number) => () =>
    events.filter((e) => ['done', 'error', 'cancelled'].includes(e.type)).length >= n
  return { orchestrator, events, emit, openai, gemini, finished }
}

async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for stream events')
    await new Promise((r) => setTimeout(r, 5))
  }
}

async function draftWithScreenshot() {
  const draft = env.sessionService.createDraft()
  const preview = await env.attachmentService.createFromCapture(draft.id, await fakeScreenshot())
  return { draft, attachmentId: preview.id }
}

describe('AIOrchestrator', () => {
  it('creates the conversation on the first question, streams the answer and saves everything', async () => {
    const s = setup({})
    const { draft, attachmentId } = await draftWithScreenshot()
    expect(await env.account.sessionStore.get(draft.id)).toBeNull() // drafts stay local

    const result = await s.orchestrator.send(
      {
        sessionId: draft.id,
        prompt: 'What is wrong with this code?',
        attachmentId,
        mode: 'openai'
      },
      s.emit
    )
    expect(result.requests).toHaveLength(1)
    await waitUntil(s.finished(1))

    const types = s.events.map((e) => e.type)
    expect(types[0]).toBe('start')
    expect(types.filter((t) => t === 'chunk').length).toBeGreaterThan(1)
    expect(types[types.length - 1]).toBe('done')
    const done = s.events.find((e) => e.type === 'done')
    expect(done).toMatchObject({ saved: true, provider: 'openai', model: 'oa-model' })

    const session = await env.account.sessionStore.get(draft.id)
    expect(session?.title).toBe('What is wrong with this code?')
    expect(env.sessionService.isDraft(draft.id)).toBe(false)

    const messages = await env.account.messageStore.listBySession(draft.id)
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(messages[1]).toMatchObject({
      provider: 'openai',
      model: 'oa-model',
      inputTokens: 10,
      outputTokens: 5
    })
    expect(messages[1]?.responseGroupId).toBe(result.responseGroupId)

    const records = await env.account.attachmentStore.listBySession(draft.id)
    expect(records).toHaveLength(1)
    expect(records[0]?.messageId).toBe(messages[0]?.id)
    expect(env.attachmentService.getPending(attachmentId)).toBeUndefined()

    const sent = s.openai.calls[0] as VisionRequest
    expect(sent.promptImages).toHaveLength(1)
    expect(sent.promptImages[0]?.base64.length).toBeGreaterThan(10)
  })

  it('preserves the original screenshot for follow-up questions', async () => {
    const s = setup({})
    const { draft, attachmentId } = await draftWithScreenshot()
    await s.orchestrator.send(
      {
        sessionId: draft.id,
        prompt: 'What is wrong with this code?',
        attachmentId,
        mode: 'openai'
      },
      s.emit
    )
    await waitUntil(s.finished(1))
    await s.orchestrator.send(
      { sessionId: draft.id, prompt: 'Can you optimize it?', mode: 'openai' },
      s.emit
    )
    await waitUntil(s.finished(2))

    const followUp = s.openai.calls[1] as VisionRequest
    expect(followUp.prompt).toBe('Can you optimize it?')
    expect(followUp.promptImages).toEqual([])
    expect(followUp.history).toHaveLength(2)
    expect(followUp.history[0]?.images).toHaveLength(1)
    expect(followUp.history[0]?.images[0]?.attachmentId).toBe(attachmentId)
    expect(followUp.history[1]?.text).toContain('openai answer')
  })

  it('Compare mode runs both providers in parallel and keeps both answers under one group', async () => {
    const s = setup({})
    const { draft, attachmentId } = await draftWithScreenshot()
    const result = await s.orchestrator.send(
      { sessionId: draft.id, prompt: 'Compare these', attachmentId, mode: 'compare' },
      s.emit
    )
    expect(result.requests.map((r) => r.provider).sort()).toEqual(['gemini', 'openai'])
    await waitUntil(s.finished(2))

    const messages = (await env.account.messageStore.listBySession(draft.id)).filter(
      (m) => m.role === 'assistant'
    )
    expect(messages.map((m) => m.provider).sort()).toEqual(['gemini', 'openai'])
    expect(new Set(messages.map((m) => m.responseGroupId)).size).toBe(1)
    expect(s.openai.calls[0]?.promptImages).toHaveLength(1)
    expect(s.gemini.calls[0]?.promptImages).toHaveLength(1)
    // Streams are independent: every event carries its own request ID.
    const ids = new Set(s.events.map((e) => e.requestId))
    expect(ids.size).toBe(2)
  })

  it('Compare mode shows the surviving answer when one provider fails', async () => {
    const failing = new ScriptedProvider('openai', async () => {
      throw httpError(401, 'Incorrect API key provided')
    })
    const s = setup({ openai: failing })
    const { draft, attachmentId } = await draftWithScreenshot()
    await s.orchestrator.send(
      { sessionId: draft.id, prompt: 'Compare', attachmentId, mode: 'compare' },
      s.emit
    )
    await waitUntil(s.finished(2))

    const error = s.events.find((e) => e.type === 'error')
    expect(error).toMatchObject({ provider: 'openai', error: { code: 'INVALID_API_KEY' } })
    expect(s.events.find((e) => e.type === 'done')).toMatchObject({ provider: 'gemini' })
    const assistants = (await env.account.messageStore.listBySession(draft.id)).filter(
      (m) => m.role === 'assistant'
    )
    expect(assistants.map((m) => m.provider)).toEqual(['gemini'])
  })

  it('never silently switches providers when the selected one fails', async () => {
    const failing = new ScriptedProvider('openai', async () => {
      throw httpError(500, 'boom')
    })
    const s = setup({ openai: failing }, { maxRetries: 0 })
    const { draft } = await draftWithScreenshot()
    await s.orchestrator.send({ sessionId: draft.id, prompt: 'hello', mode: 'openai' }, s.emit)
    await waitUntil(s.finished(1))
    expect(s.gemini.calls).toHaveLength(0)
    expect(s.events.at(-1)).toMatchObject({ type: 'error', provider: 'openai' })
  })

  it('reports a missing API key as an error event without calling the provider', async () => {
    const s = setup({}, { keys: ['gemini'] })
    const { draft } = await draftWithScreenshot()
    await s.orchestrator.send({ sessionId: draft.id, prompt: 'hello', mode: 'compare' }, s.emit)
    await waitUntil(s.finished(2))
    expect(s.openai.calls).toHaveLength(0)
    expect(s.events.find((e) => e.type === 'error')).toMatchObject({
      provider: 'openai',
      error: { code: 'PROVIDER_NOT_CONFIGURED' }
    })
    expect(s.events.find((e) => e.type === 'done')).toMatchObject({ provider: 'gemini' })
  })

  it('retries transient failures before any text has streamed', async () => {
    const flaky = new ScriptedProvider('openai', async (c) => {
      if (c.attempt < 3)
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
      c.chunk('finally ')
      return 'finally '
    })
    const s = setup({ openai: flaky })
    const { draft } = await draftWithScreenshot()
    await s.orchestrator.send({ sessionId: draft.id, prompt: 'hello', mode: 'openai' }, s.emit)
    await waitUntil(s.finished(1))
    expect(flaky.calls).toHaveLength(3)
    expect(s.events.at(-1)).toMatchObject({ type: 'done' })
    expect(s.events.filter((e) => e.type === 'error')).toHaveLength(0)
  })

  it('stops after the retry limit', async () => {
    const down = new ScriptedProvider('openai', async () => {
      throw httpError(503, 'unavailable')
    })
    const s = setup({ openai: down })
    const { draft } = await draftWithScreenshot()
    await s.orchestrator.send({ sessionId: draft.id, prompt: 'hello', mode: 'openai' }, s.emit)
    await waitUntil(s.finished(1))
    expect(down.calls).toHaveLength(3) // first try plus two retries
    expect(s.events.at(-1)).toMatchObject({ type: 'error', error: { code: 'SERVER_ERROR' } })
  })

  it.each([
    ['invalid credentials', 401, 'INVALID_API_KEY'],
    ['invalid request', 400, 'INVALID_REQUEST'],
    ['quota', 429, 'RATE_LIMIT']
  ])('does not retry non-transient failures (%s)', async (_name, status, code) => {
    const provider = new ScriptedProvider('openai', async () => {
      throw httpError(
        status,
        status === 429 ? 'insufficient_quota exceeded your current quota' : 'bad'
      )
    })
    const s = setup({ openai: provider })
    const { draft } = await draftWithScreenshot()
    await s.orchestrator.send({ sessionId: draft.id, prompt: 'hello', mode: 'openai' }, s.emit)
    await waitUntil(s.finished(1))
    if (status === 429) {
      expect(provider.calls).toHaveLength(1)
      expect(s.events.at(-1)).toMatchObject({ error: { code: 'QUOTA_EXCEEDED' } })
    } else {
      expect(provider.calls).toHaveLength(1)
      expect(s.events.at(-1)).toMatchObject({ error: { code } })
    }
  })

  it('never retries once text has already streamed', async () => {
    const provider = new ScriptedProvider('openai', async (c) => {
      c.chunk('partial ')
      throw httpError(503, 'dropped mid-stream')
    })
    const s = setup({ openai: provider })
    const { draft } = await draftWithScreenshot()
    await s.orchestrator.send({ sessionId: draft.id, prompt: 'hello', mode: 'openai' }, s.emit)
    await waitUntil(s.finished(1))
    expect(provider.calls).toHaveLength(1)
    expect(s.events.at(-1)).toMatchObject({ type: 'error' })
  })

  it('cancels a running request and keeps the partial answer', async () => {
    const slow = new ScriptedProvider('openai', async (c) => {
      c.chunk('The answer so far')
      return aborted(c.signal)
    })
    const s = setup({ openai: slow })
    const { draft } = await draftWithScreenshot()
    await s.orchestrator.send({ sessionId: draft.id, prompt: 'hello', mode: 'openai' }, s.emit)
    await waitUntil(() => s.events.some((e) => e.type === 'chunk'))
    s.orchestrator.cancel({ sessionId: draft.id })
    await waitUntil(s.finished(1))
    const cancelled = s.events.at(-1)
    expect(cancelled).toMatchObject({ type: 'cancelled' })
    expect((cancelled as { message: { content: string } }).message.content).toBe(
      'The answer so far'
    )
    expect((await env.account.messageStore.listBySession(draft.id)).map((m) => m.role)).toEqual([
      'user',
      'assistant'
    ])
    expect(s.orchestrator.hasActiveRequests(draft.id)).toBe(false)
  })

  it('cancelling by request ID stops only that request in Compare mode', async () => {
    const slow = new ScriptedProvider('openai', async (c) => aborted(c.signal))
    const s = setup({ openai: slow })
    const { draft } = await draftWithScreenshot()
    const { requests } = await s.orchestrator.send(
      { sessionId: draft.id, prompt: 'hello', mode: 'compare' },
      s.emit
    )
    await waitUntil(s.finished(1))
    s.orchestrator.cancel({ requestId: requests.find((r) => r.provider === 'openai')?.requestId })
    await waitUntil(s.finished(2))
    expect(s.events.find((e) => e.type === 'cancelled')).toMatchObject({
      provider: 'openai',
      message: null
    })
    expect(s.events.find((e) => e.type === 'done')).toMatchObject({ provider: 'gemini' })
  })

  it('discards the answer when the conversation is deleted while streaming', async () => {
    const slow = new ScriptedProvider('openai', async (c) => {
      c.chunk('text')
      return aborted(c.signal)
    })
    const s = setup({ openai: slow })
    const { draft } = await draftWithScreenshot()
    await s.orchestrator.send({ sessionId: draft.id, prompt: 'hello', mode: 'openai' }, s.emit)
    await waitUntil(() => s.events.some((e) => e.type === 'chunk'))
    s.orchestrator.cancel({ sessionId: draft.id }, { discard: true })
    await waitUntil(s.finished(1))
    expect(s.events.at(-1)).toMatchObject({ type: 'cancelled', message: null })
    expect((await env.account.messageStore.listBySession(draft.id)).map((m) => m.role)).toEqual([
      'user'
    ])
  })

  it('aborts a stream that goes silent and reports a timeout', async () => {
    const silent = new ScriptedProvider('openai', async (c) => aborted(c.signal))
    const s = setup({ openai: silent }, { idleTimeoutMs: 30, maxRetries: 0 })
    const { draft } = await draftWithScreenshot()
    await s.orchestrator.send({ sessionId: draft.id, prompt: 'hello', mode: 'openai' }, s.emit)
    await waitUntil(s.finished(1))
    expect(s.events.at(-1)).toMatchObject({ type: 'error', error: { code: 'TIMEOUT' } })
  })

  it('still shows the answer when it cannot be saved, and flags it as unsaved', async () => {
    const provider = new ScriptedProvider('openai', async (c) => {
      c.chunk('Hello ')
      env.account.offline = true // connection drops after the answer is generated
      return 'Hello '
    })
    const s = setup({ openai: provider })
    const { draft } = await draftWithScreenshot()
    await s.orchestrator.send({ sessionId: draft.id, prompt: 'hello', mode: 'openai' }, s.emit)
    await waitUntil(s.finished(1))
    const done = s.events.at(-1) as Extract<StreamEvent, { type: 'done' }>
    expect(done.type).toBe('done')
    expect(done.saved).toBe(false)
    expect(done.message.content).toBe('Hello ')
  })

  it('rejects screenshots from another conversation, unknown conversations and overlapping sends', async () => {
    const slow = new ScriptedProvider('openai', async (c) => aborted(c.signal))
    const s = setup({ openai: slow })
    const a = await draftWithScreenshot()
    const b = await draftWithScreenshot()

    await expect(
      s.orchestrator.send(
        { sessionId: a.draft.id, prompt: 'x', attachmentId: b.attachmentId, mode: 'openai' },
        s.emit
      )
    ).rejects.toMatchObject({ code: 'ATTACHMENT_NOT_FOUND' })
    await expect(
      s.orchestrator.send(
        { sessionId: '99999999-9999-4999-8999-999999999999', prompt: 'x', mode: 'openai' },
        s.emit
      )
    ).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })

    await s.orchestrator.send(
      { sessionId: a.draft.id, prompt: 'first', attachmentId: a.attachmentId, mode: 'openai' },
      s.emit
    )
    await expect(
      s.orchestrator.send({ sessionId: a.draft.id, prompt: 'second', mode: 'openai' }, s.emit)
    ).rejects.toMatchObject({
      code: 'INVALID_REQUEST'
    })
    s.orchestrator.cancel({ sessionId: a.draft.id })
    await waitUntil(s.finished(1))
  })

  it('rolls back and keeps the draft usable when the screenshot cannot be attached', async () => {
    const s = setup({})
    const { draft, attachmentId } = await draftWithScreenshot()
    const original = env.account.attachmentStore.insert
    env.account.attachmentStore.insert = async () => {
      throw new AppException('DATABASE', 'The screenshot record could not be saved.')
    }
    await expect(
      s.orchestrator.send(
        { sessionId: draft.id, prompt: 'hello', attachmentId, mode: 'openai' },
        s.emit
      )
    ).rejects.toMatchObject({ code: 'DATABASE' })

    expect(env.account.sessions.size).toBe(0)
    expect(env.account.messages).toHaveLength(0)
    expect(env.sessionService.isDraft(draft.id)).toBe(true)
    expect(env.attachmentService.getPending(attachmentId)).toBeDefined()
    expect(s.openai.calls).toHaveLength(0)

    env.account.attachmentStore.insert = original
    await s.orchestrator.send(
      { sessionId: draft.id, prompt: 'hello', attachmentId, mode: 'openai' },
      s.emit
    )
    await waitUntil(s.finished(1))
    expect(s.events.at(-1)).toMatchObject({ type: 'done' })
  })
})
