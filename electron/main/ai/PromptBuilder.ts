import type { AttachmentRef, ChatMessage, Provider } from '@shared/types'
import { LIMITS } from '@shared/constants'
import {
  mergeTurns,
  type NormalizedImage,
  type NormalizedMessage,
  type VisionRequest
} from './types'

const BASE_INSTRUCTION = `You are Visionary, an assistant that answers questions about a screenshot the user captured from their own screen.

- Inspect the screenshot carefully before answering and identify the details that matter for the question.
- Answer the user's actual question. Their question is the primary instruction; do not force a fixed template onto your answer.
- If part of the image is unclear, cut off, or too small to read, say so and explain what you can and cannot tell. Do not invent text, numbers or details that are not supported by the image.
- Preserve code exactly, including indentation, and put code in fenced blocks with a language tag. Keep mathematical notation intact.
- Use structure such as short lists, steps or headings only when it makes the answer easier to follow.
- For follow-up questions, the original screenshot is still the context unless the user attaches a new one.
- Reply in the language the user writes in.`

const TRUNCATION_NOTE =
  'Some of the earliest follow-up messages were left out to fit the context window. The original screenshot and the most recent messages are included.'

interface Turn {
  role: 'user' | 'assistant'
  text: string
  attachmentIds: string[]
}

export interface BuildInput {
  requestId: string
  provider: Provider
  model: string
  /** Every message in the session in order. The last one must be the new user question. */
  sessionMessages: ChatMessage[]
  attachments: AttachmentRef[]
  loadImage: (attachmentId: string) => Promise<NormalizedImage | null>
  tokenBudget?: number
  maxImages?: number
}

/** Rough token estimate. Good enough for budgeting a context window without a tokenizer. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4) + 4
}

export class PromptBuilder {
  async build(input: BuildInput): Promise<VisionRequest> {
    const { sessionMessages } = input
    const latest = sessionMessages[sessionMessages.length - 1]
    if (!latest || latest.role !== 'user') {
      throw new Error('PromptBuilder expects the newest message to be the user question')
    }

    const attachmentsByMessage = new Map<string, string[]>()
    for (const a of input.attachments) {
      if (!a.messageId) continue
      attachmentsByMessage.set(a.messageId, [
        ...(attachmentsByMessage.get(a.messageId) ?? []),
        a.id
      ])
    }

    const turns = this.toTurns(sessionMessages.slice(0, -1), input.provider, attachmentsByMessage)
    const latestImageIds = attachmentsByMessage.get(latest.id) ?? []

    const { kept, truncated } = this.fitBudget(
      turns,
      latest.content,
      input.tokenBudget ?? LIMITS.historyTokenBudget
    )

    const imageIds = this.pickImages(
      kept,
      latestImageIds,
      input.maxImages ?? LIMITS.maxImagesPerRequest
    )
    const loaded = new Map<string, NormalizedImage>()
    for (const id of imageIds) {
      const image = await input.loadImage(id)
      if (image) loaded.set(id, image)
    }

    const history: NormalizedMessage[] = mergeTurns(
      kept.map((turn) => ({
        role: turn.role,
        text: turn.text,
        images: turn.attachmentIds.flatMap((id) => {
          const image = loaded.get(id)
          return image ? [image] : []
        })
      }))
    )
    const promptImages = latestImageIds.flatMap((id) => {
      const image = loaded.get(id)
      return image ? [image] : []
    })
    const firstImage = history.flatMap((m) => m.images)[0] ?? promptImages[0]

    return {
      requestId: input.requestId,
      attachmentId: firstImage?.attachmentId ?? null,
      prompt: latest.content,
      promptImages,
      history,
      systemPrompt: truncated ? `${BASE_INSTRUCTION}\n\n${TRUNCATION_NOTE}` : BASE_INSTRUCTION,
      model: { provider: input.provider, model: input.model }
    }
  }

  /**
   * Compare mode stores two assistant answers per question. When building a request for one
   * provider, use that provider's own earlier answer, and fall back to the other one.
   */
  private toTurns(
    history: ChatMessage[],
    provider: Provider,
    images: Map<string, string[]>
  ): Turn[] {
    const turns: Turn[] = []
    const seenGroups = new Set<string>()
    for (const message of history) {
      if (message.role === 'assistant' && message.responseGroupId) {
        const group = message.responseGroupId
        if (seenGroups.has(group)) continue
        seenGroups.add(group)
        const candidates = history.filter(
          (m) => m.role === 'assistant' && m.responseGroupId === group
        )
        const chosen = candidates.find((m) => m.provider === provider) ?? candidates[0] ?? message
        turns.push({ role: 'assistant', text: chosen.content, attachmentIds: [] })
      } else {
        turns.push({
          role: message.role,
          text: message.content,
          attachmentIds: images.get(message.id) ?? []
        })
      }
    }
    return turns
  }

  /**
   * Keeps the turn that carries the original screenshot (or the first turn) plus as many of the most
   * recent turns as fit. Older turns in the middle are dropped first.
   */
  private fitBudget(
    turns: Turn[],
    latestText: string,
    budget: number
  ): { kept: Turn[]; truncated: boolean } {
    if (turns.length === 0) return { kept: [], truncated: false }
    const firstWithImage = turns.findIndex((t) => t.attachmentIds.length > 0)
    const pinned = firstWithImage === -1 ? 0 : firstWithImage

    let remaining = budget - estimateTokens(latestText) - estimateTokens(turns[pinned]?.text ?? '')
    const keep = new Set<number>([pinned])
    for (let i = turns.length - 1; i >= 0; i--) {
      if (i === pinned) continue
      const cost = estimateTokens(turns[i]?.text ?? '')
      if (cost > remaining) break
      remaining -= cost
      keep.add(i)
    }
    const kept = turns.filter((_, i) => keep.has(i))
    return { kept, truncated: kept.length < turns.length }
  }

  /** At most `max` screenshots per request: always the original one, then the newest. */
  private pickImages(kept: Turn[], latestIds: string[], max: number): string[] {
    const ordered = [...kept.flatMap((t) => t.attachmentIds), ...latestIds]
    if (ordered.length <= max) return ordered
    const [first, ...rest] = ordered
    return [first as string, ...rest.slice(-(max - 1))]
  }
}
