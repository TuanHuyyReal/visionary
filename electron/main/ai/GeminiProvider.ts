import { GoogleGenAI, type Content, type GenerateContentResponse } from '@google/genai'
import { AppException } from '@shared/errors'
import { AI_CONFIG } from '@shared/constants'
import {
  ProviderStreamError,
  buildTurns,
  type AIProvider,
  type StreamHandlers,
  type TokenUsage,
  type VisionRequest,
  type VisionResponse
} from './types'

export interface GeminiProviderDeps {
  getApiKey: () => string | null | Promise<string | null>
  /** Override in tests. */
  createClient?: (apiKey: string) => GoogleGenAI
}

/** Converts the neutral conversation to Gemini `contents`. Gemini calls the assistant role "model". */
export function toGeminiContents(request: VisionRequest): Content[] {
  return buildTurns(request).map((turn): Content => {
    if (turn.role === 'assistant') return { role: 'model', parts: [{ text: turn.text }] }
    return {
      role: 'user',
      parts: [
        { text: turn.text },
        ...turn.images.map((image) => ({
          inlineData: { mimeType: image.mimeType, data: image.base64 }
        }))
      ]
    }
  })
}

export class GeminiProvider implements AIProvider {
  readonly id = 'gemini' as const
  private readonly controllers = new Map<string, AbortController>()

  constructor(private readonly deps: GeminiProviderDeps) {}

  async analyze(request: VisionRequest): Promise<VisionResponse> {
    const started = Date.now()
    const controller = this.track(request.requestId)
    try {
      const response = await (await this.client()).models.generateContent({
        model: request.model.model,
        contents: toGeminiContents(request),
        config: { systemInstruction: request.systemPrompt, abortSignal: controller.signal }
      })
      assertNotBlocked(response, response.text ?? '')
      return {
        content: response.text ?? '',
        provider: 'gemini',
        model: request.model.model,
        usage: usageOf(response),
        metadata: {
          requestId: request.requestId,
          latencyMs: Date.now() - started,
          finishReason: response.candidates?.[0]?.finishReason ?? null
        }
      }
    } finally {
      this.controllers.delete(request.requestId)
    }
  }

  async stream(request: VisionRequest, handlers: StreamHandlers): Promise<VisionResponse> {
    const started = Date.now()
    const controller = this.track(request.requestId)
    let content = ''
    let usage: TokenUsage = { inputTokens: null, outputTokens: null }
    let finishReason: string | null = null
    let last: GenerateContentResponse | null = null
    try {
      const stream = await (await this.client()).models.generateContentStream({
        model: request.model.model,
        contents: toGeminiContents(request),
        config: { systemInstruction: request.systemPrompt, abortSignal: controller.signal }
      })
      for await (const chunk of stream) {
        last = chunk
        const text = chunk.text
        if (text) {
          content += text
          handlers.onChunk(text)
        }
        if (chunk.usageMetadata) usage = usageOf(chunk)
        finishReason = chunk.candidates?.[0]?.finishReason ?? finishReason
      }
      if (last) assertNotBlocked(last, content)
      return {
        content,
        provider: 'gemini',
        model: request.model.model,
        usage,
        metadata: { requestId: request.requestId, latencyMs: Date.now() - started, finishReason }
      }
    } finally {
      this.controllers.delete(request.requestId)
    }
  }

  cancel(requestId: string): void {
    this.controllers.get(requestId)?.abort()
  }

  async testConnection(model: string): Promise<void> {
    await (await this.client()).models.get({ model })
  }

  private track(requestId: string): AbortController {
    const controller = new AbortController()
    this.controllers.set(requestId, controller)
    return controller
  }

  private async client(): Promise<GoogleGenAI> {
    const apiKey = await this.deps.getApiKey()
    if (!apiKey) {
      throw new AppException(
        'PROVIDER_NOT_CONFIGURED',
        'Add your Gemini API key in Settings to use Gemini.',
        {
          provider: 'gemini'
        }
      )
    }
    return (
      this.deps.createClient?.(apiKey) ??
      new GoogleGenAI({ apiKey, httpOptions: { timeout: AI_CONFIG.idleTimeoutMs * 2 } })
    )
  }
}

function usageOf(response: GenerateContentResponse): TokenUsage {
  const meta = response.usageMetadata
  if (!meta) return { inputTokens: null, outputTokens: null }
  const output = (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0)
  return {
    inputTokens: meta.promptTokenCount ?? null,
    outputTokens: meta.candidatesTokenCount === undefined ? null : output
  }
}

/** Gemini reports safety blocks as an empty answer plus a reason, not as an HTTP error. */
function assertNotBlocked(response: GenerateContentResponse, content: string): void {
  if (content.trim().length > 0) return
  const blockReason = response.promptFeedback?.blockReason
  const finish = response.candidates?.[0]?.finishReason
  if (blockReason)
    throw new ProviderStreamError('Gemini blocked this request', String(blockReason), 400)
  if (finish && String(finish) !== 'STOP')
    throw new ProviderStreamError(`Gemini stopped: ${String(finish)}`, String(finish), 400)
}
