import OpenAI from 'openai'
import type { ResponseInputItem } from 'openai/resources/responses/responses'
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

export interface OpenAIProviderDeps {
  getApiKey: () => string | null | Promise<string | null>
  /** Override in tests. */
  createClient?: (apiKey: string) => OpenAI
}

/** Converts the neutral conversation to the Responses API input format. */
export function toOpenAIInput(request: VisionRequest): ResponseInputItem[] {
  return buildTurns(request).map((turn): ResponseInputItem => {
    if (turn.role === 'assistant') return { role: 'assistant', content: turn.text }
    return {
      role: 'user',
      content: [
        { type: 'input_text', text: turn.text },
        ...turn.images.map((image) => ({
          type: 'input_image' as const,
          image_url: `data:${image.mimeType};base64,${image.base64}`,
          detail: 'auto' as const
        }))
      ]
    }
  })
}

export class OpenAIProvider implements AIProvider {
  readonly id = 'openai' as const
  private readonly controllers = new Map<string, AbortController>()

  constructor(private readonly deps: OpenAIProviderDeps) {}

  async analyze(request: VisionRequest): Promise<VisionResponse> {
    const started = Date.now()
    const controller = this.track(request.requestId)
    try {
      const response = await (await this.client()).responses.create(
        { ...this.baseBody(request), stream: false },
        { signal: controller.signal }
      )
      const failure = response.error
      if (failure) throw new ProviderStreamError(failure.message, failure.code)
      return {
        content: response.output_text,
        provider: 'openai',
        model: request.model.model,
        usage: usageOf(response.usage),
        metadata: {
          requestId: request.requestId,
          latencyMs: Date.now() - started,
          finishReason: response.status ?? null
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
    try {
      const stream = await (await this.client()).responses.create(
        { ...this.baseBody(request), stream: true },
        { signal: controller.signal }
      )
      for await (const event of stream) {
        switch (event.type) {
          case 'response.output_text.delta':
            content += event.delta
            handlers.onChunk(event.delta)
            break
          case 'response.completed':
          case 'response.incomplete':
            usage = usageOf(event.response.usage)
            finishReason = event.response.status ?? event.type
            break
          case 'response.failed':
            throw new ProviderStreamError(
              event.response.error?.message ?? 'The response failed',
              event.response.error?.code ?? null
            )
          case 'error':
            throw new ProviderStreamError(event.message, event.code)
          default:
            break
        }
      }
      return {
        content,
        provider: 'openai',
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
    await (await this.client()).models.retrieve(model)
  }

  private baseBody(request: VisionRequest) {
    return {
      model: request.model.model,
      instructions: request.systemPrompt,
      input: toOpenAIInput(request),
      // Screenshots are the user's data: do not ask OpenAI to retain the response server-side.
      store: false
    }
  }

  private track(requestId: string): AbortController {
    const controller = new AbortController()
    this.controllers.set(requestId, controller)
    return controller
  }

  private async client(): Promise<OpenAI> {
    const apiKey = await this.deps.getApiKey()
    if (!apiKey) {
      throw new AppException(
        'PROVIDER_NOT_CONFIGURED',
        'Add your OpenAI API key in Settings to use OpenAI.',
        {
          provider: 'openai'
        }
      )
    }
    // Retries are handled by the orchestrator so that they only happen before text has streamed.
    return (
      this.deps.createClient?.(apiKey) ??
      new OpenAI({ apiKey, maxRetries: 0, timeout: AI_CONFIG.idleTimeoutMs * 2 })
    )
  }
}

function usageOf(
  usage: { input_tokens: number; output_tokens: number } | null | undefined
): TokenUsage {
  return { inputTokens: usage?.input_tokens ?? null, outputTokens: usage?.output_tokens ?? null }
}
