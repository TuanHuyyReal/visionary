import type { Provider } from '@shared/types'

export interface TokenUsage {
  inputTokens: number | null
  outputTokens: number | null
}

export interface NormalizedImage {
  attachmentId: string
  mimeType: string
  base64: string
}

/** Provider-neutral conversation turn. Each provider converts this to its own wire format. */
export interface NormalizedMessage {
  role: 'user' | 'assistant'
  text: string
  images: NormalizedImage[]
}

export interface ModelConfig {
  provider: Provider
  model: string
}

export interface VisionRequest {
  requestId: string
  /** The original screenshot of the conversation, when there is one. */
  attachmentId: string | null
  /** The user's newest question. */
  prompt: string
  /** Screenshots attached to the newest question (usually empty for follow-ups). */
  promptImages: NormalizedImage[]
  /** Earlier turns, oldest first. The original screenshot rides on its first turn. */
  history: NormalizedMessage[]
  systemPrompt: string
  model: ModelConfig
}

export interface VisionResponse {
  content: string
  provider: Provider
  model: string
  usage: TokenUsage
  metadata: { requestId: string; latencyMs: number; finishReason: string | null }
}

export interface StreamHandlers {
  onChunk(text: string): void
}

export interface AIProvider {
  readonly id: Provider
  /** One-shot request that resolves with the complete answer. */
  analyze(request: VisionRequest): Promise<VisionResponse>
  /** Streams text through `handlers.onChunk` and resolves with the complete answer. */
  stream(request: VisionRequest, handlers: StreamHandlers): Promise<VisionResponse>
  cancel(requestId: string): void
  /** Verifies that the stored key works and the model ID exists. Throws a provider error otherwise. */
  testConnection(model: string): Promise<void>
}

/** Joins consecutive turns from the same role, because some APIs reject back-to-back user turns. */
export function mergeTurns(turns: NormalizedMessage[]): NormalizedMessage[] {
  const merged: NormalizedMessage[] = []
  for (const turn of turns) {
    const previous = merged[merged.length - 1]
    if (previous && previous.role === turn.role) {
      previous.text = [previous.text, turn.text].filter(Boolean).join('\n\n')
      previous.images = [...previous.images, ...turn.images]
    } else {
      merged.push({ ...turn, images: [...turn.images] })
    }
  }
  return merged
}

/** The full ordered conversation for a request: history followed by the newest user turn. */
export function buildTurns(request: VisionRequest): NormalizedMessage[] {
  return mergeTurns([
    ...request.history,
    { role: 'user', text: request.prompt, images: request.promptImages }
  ])
}

/** Raised by providers for failures that do not arrive as thrown SDK errors (failed stream events). */
export class ProviderStreamError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
    readonly status: number | null = null
  ) {
    super(message)
    this.name = 'ProviderStreamError'
  }
}
