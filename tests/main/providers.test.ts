import type OpenAI from 'openai'
import type { GoogleGenAI } from '@google/genai'
import { describe, expect, it, vi } from 'vitest'
import { AppException } from '@shared/errors'
import { GeminiProvider, toGeminiContents } from '../../electron/main/ai/GeminiProvider'
import { OpenAIProvider, toOpenAIInput } from '../../electron/main/ai/OpenAIProvider'
import { normalizeProviderError } from '../../electron/main/ai/AIErrorHandler'
import type { VisionRequest } from '../../electron/main/ai/types'

const request = (over: Partial<VisionRequest> = {}): VisionRequest => ({
  requestId: 'req-1',
  attachmentId: 'img-1',
  prompt: 'Can you optimize it?',
  promptImages: [],
  history: [
    {
      role: 'user',
      text: 'What is wrong with this code?',
      images: [{ attachmentId: 'img-1', mimeType: 'image/jpeg', base64: 'AAAA' }]
    },
    { role: 'assistant', text: 'Off by one.', images: [] }
  ],
  systemPrompt: 'SYSTEM',
  model: { provider: 'openai', model: 'model-x' },
  ...over
})

async function* events<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) yield item
}

/** A stream that stays open until its abort signal fires, like a slow network response. */
function hangingStream(signal: AbortSignal, firstChunk?: unknown): AsyncGenerator<unknown> {
  return (async function* () {
    if (firstChunk !== undefined) yield firstChunk
    await new Promise<void>((_, reject) => {
      signal.addEventListener('abort', () =>
        reject(Object.assign(new Error('Request was aborted.'), { name: 'AbortError' }))
      )
    })
  })()
}

describe('OpenAIProvider', () => {
  it('converts the conversation to Responses API input, keeping the original image in history', () => {
    const input = toOpenAIInput(request())
    expect(input).toHaveLength(3)
    expect(input[0]).toEqual({
      role: 'user',
      content: [
        { type: 'input_text', text: 'What is wrong with this code?' },
        { type: 'input_image', image_url: 'data:image/jpeg;base64,AAAA', detail: 'auto' }
      ]
    })
    expect(input[1]).toEqual({ role: 'assistant', content: 'Off by one.' })
    expect(input[2]).toEqual({
      role: 'user',
      content: [{ type: 'input_text', text: 'Can you optimize it?' }]
    })
  })

  it('streams text deltas, reports usage, and sends the expected request', async () => {
    const create = vi.fn().mockResolvedValue(
      events([
        { type: 'response.created' },
        { type: 'response.output_text.delta', delta: 'Hel' },
        { type: 'response.output_text.delta', delta: 'lo' },
        {
          type: 'response.completed',
          response: { status: 'completed', usage: { input_tokens: 11, output_tokens: 7 } }
        }
      ])
    )
    const provider = new OpenAIProvider({
      getApiKey: () => 'sk-test-key-123456',
      createClient: () => ({ responses: { create } }) as unknown as OpenAI
    })
    const chunks: string[] = []
    const result = await provider.stream(request(), { onChunk: (c) => chunks.push(c) })

    expect(chunks).toEqual(['Hel', 'lo'])
    expect(result.content).toBe('Hello')
    expect(result.usage).toEqual({ inputTokens: 11, outputTokens: 7 })
    expect(result.metadata.finishReason).toBe('completed')

    const [body, options] = create.mock.calls[0] as [
      Record<string, unknown>,
      { signal: AbortSignal }
    ]
    expect(body).toMatchObject({
      model: 'model-x',
      instructions: 'SYSTEM',
      stream: true,
      store: false
    })
    expect(options.signal).toBeInstanceOf(AbortSignal)
  })

  it('raises failed response events as normalizable errors', async () => {
    const create = vi.fn().mockResolvedValue(
      events([
        {
          type: 'response.failed',
          response: {
            error: { message: 'You exceeded your current quota', code: 'insufficient_quota' }
          }
        }
      ])
    )
    const provider = new OpenAIProvider({
      getApiKey: () => 'sk-x',
      createClient: () => ({ responses: { create } }) as unknown as OpenAI
    })
    const error = await provider.stream(request(), { onChunk: () => {} }).catch((e) => e)
    expect(normalizeProviderError('openai', error).code).toBe('QUOTA_EXCEEDED')
  })

  it('cancels an in-flight stream through its abort signal', async () => {
    const create = vi
      .fn()
      .mockImplementation(async (_body, options: { signal: AbortSignal }) =>
        hangingStream(options.signal, { type: 'response.output_text.delta', delta: 'partial' })
      )
    const provider = new OpenAIProvider({
      getApiKey: () => 'sk-x',
      createClient: () => ({ responses: { create } }) as unknown as OpenAI
    })
    const chunks: string[] = []
    const pending = provider.stream(request(), { onChunk: (c) => chunks.push(c) }).catch((e) => e)
    await vi.waitFor(() => expect(chunks).toEqual(['partial']))
    provider.cancel('req-1')
    expect(normalizeProviderError('openai', await pending).code).toBe('CANCELLED')
  })

  it('supports one-shot analyze()', async () => {
    const create = vi.fn().mockResolvedValue({
      output_text: 'Done',
      status: 'completed',
      usage: { input_tokens: 3, output_tokens: 2 },
      error: null
    })
    const provider = new OpenAIProvider({
      getApiKey: () => 'sk-x',
      createClient: () => ({ responses: { create } }) as unknown as OpenAI
    })
    const result = await provider.analyze(request())
    expect(result).toMatchObject({
      content: 'Done',
      provider: 'openai',
      usage: { inputTokens: 3, outputTokens: 2 }
    })
    expect(create.mock.calls[0]?.[0]).toMatchObject({ stream: false, store: false })
  })

  it('verifies a key and model with models.retrieve', async () => {
    const retrieve = vi.fn().mockResolvedValue({ id: 'model-x' })
    const provider = new OpenAIProvider({
      getApiKey: () => 'sk-x',
      createClient: () => ({ models: { retrieve } }) as unknown as OpenAI
    })
    await provider.testConnection('model-x')
    expect(retrieve).toHaveBeenCalledWith('model-x')
  })

  it('reports a missing key as PROVIDER_NOT_CONFIGURED without touching the network', async () => {
    const create = vi.fn()
    const provider = new OpenAIProvider({
      getApiKey: () => null,
      createClient: () => ({ responses: { create } }) as unknown as OpenAI
    })
    await expect(provider.stream(request(), { onChunk: () => {} })).rejects.toMatchObject({
      code: 'PROVIDER_NOT_CONFIGURED'
    })
    expect(create).not.toHaveBeenCalled()
    expect(AppException).toBeDefined()
  })
})

describe('GeminiProvider', () => {
  const gemRequest = () => request({ model: { provider: 'gemini', model: 'gem-x' } })

  it('converts the conversation to Gemini contents with inline image data and the "model" role', () => {
    const contents = toGeminiContents(gemRequest())
    expect(contents).toEqual([
      {
        role: 'user',
        parts: [
          { text: 'What is wrong with this code?' },
          { inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }
        ]
      },
      { role: 'model', parts: [{ text: 'Off by one.' }] },
      { role: 'user', parts: [{ text: 'Can you optimize it?' }] }
    ])
  })

  it('streams chunks and reads usage metadata', async () => {
    const generateContentStream = vi.fn().mockResolvedValue(
      events([
        { text: 'Hi ', candidates: [{}] },
        {
          text: 'there',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 5, thoughtsTokenCount: 3 }
        }
      ])
    )
    const provider = new GeminiProvider({
      getApiKey: () => 'AIza-test',
      createClient: () => ({ models: { generateContentStream } }) as unknown as GoogleGenAI
    })
    const chunks: string[] = []
    const result = await provider.stream(gemRequest(), { onChunk: (c) => chunks.push(c) })
    expect(chunks).toEqual(['Hi ', 'there'])
    expect(result.content).toBe('Hi there')
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 8 })
    expect(result.metadata.finishReason).toBe('STOP')
    const params = generateContentStream.mock.calls[0]?.[0] as {
      model: string
      config: { systemInstruction: string; abortSignal: AbortSignal }
    }
    expect(params.model).toBe('gem-x')
    expect(params.config.systemInstruction).toBe('SYSTEM')
    expect(params.config.abortSignal).toBeInstanceOf(AbortSignal)
  })

  it('cancels through the abort signal', async () => {
    const generateContentStream = vi
      .fn()
      .mockImplementation(async (params: { config: { abortSignal: AbortSignal } }) =>
        hangingStream(params.config.abortSignal, { text: 'partial', candidates: [{}] })
      )
    const provider = new GeminiProvider({
      getApiKey: () => 'k',
      createClient: () => ({ models: { generateContentStream } }) as unknown as GoogleGenAI
    })
    const chunks: string[] = []
    const pending = provider
      .stream(gemRequest(), { onChunk: (c) => chunks.push(c) })
      .catch((e) => e)
    await vi.waitFor(() => expect(chunks).toEqual(['partial']))
    provider.cancel('req-1')
    expect(normalizeProviderError('gemini', await pending).code).toBe('CANCELLED')
  })

  it('turns a safety block (empty answer plus reason) into a clear error', async () => {
    const generateContentStream = vi
      .fn()
      .mockResolvedValue(
        events([{ text: '', candidates: [], promptFeedback: { blockReason: 'SAFETY' } }])
      )
    const provider = new GeminiProvider({
      getApiKey: () => 'k',
      createClient: () => ({ models: { generateContentStream } }) as unknown as GoogleGenAI
    })
    const error = await provider.stream(gemRequest(), { onChunk: () => {} }).catch((e) => e)
    expect(normalizeProviderError('gemini', error).code).toBe('INVALID_REQUEST')
  })

  it('supports one-shot analyze() and connection testing', async () => {
    const generateContent = vi.fn().mockResolvedValue({
      text: 'Answer',
      candidates: [{ finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 1 }
    })
    const get = vi.fn().mockResolvedValue({ name: 'models/gem-x' })
    const provider = new GeminiProvider({
      getApiKey: () => 'k',
      createClient: () => ({ models: { generateContent, get } }) as unknown as GoogleGenAI
    })
    expect(await provider.analyze(gemRequest())).toMatchObject({
      content: 'Answer',
      usage: { inputTokens: 4, outputTokens: 1 }
    })
    await provider.testConnection('gem-x')
    expect(get).toHaveBeenCalledWith({ model: 'gem-x' })
  })

  it('reports a missing key as PROVIDER_NOT_CONFIGURED', async () => {
    const provider = new GeminiProvider({ getApiKey: () => null })
    await expect(provider.stream(gemRequest(), { onChunk: () => {} })).rejects.toMatchObject({
      code: 'PROVIDER_NOT_CONFIGURED'
    })
  })
})
