import type { AppError, ChatMessage, Provider } from '@shared/types'
import type { StreamState } from '@/stores/conversationStore'

export interface Answer {
  /** Stable key: the request ID while live, the message ID once saved. */
  key: string
  provider: Provider
  model: string
  text: string
  status: 'streaming' | 'done' | 'error'
  error?: AppError
  message?: ChatMessage
  unsaved?: boolean
}

export type Turn =
  | { kind: 'user'; key: string; message: ChatMessage }
  | { kind: 'answers'; key: string; groupId: string; answers: Answer[] }

/**
 * Arranges stored messages and live streams into what the window shows: each user question
 * followed by one block of answers. Compare mode puts two answers (OpenAI and Gemini) in a block,
 * whether they are still streaming, finished, or failed.
 */
export function buildTurns(
  messages: ChatMessage[],
  streams: Record<string, StreamState>,
  unsaved: Record<string, true> = {}
): Turn[] {
  const turns: Turn[] = []
  const groups = new Map<string, Extract<Turn, { kind: 'answers' }>>()

  const groupFor = (groupId: string): Extract<Turn, { kind: 'answers' }> => {
    let turn = groups.get(groupId)
    if (!turn) {
      turn = { kind: 'answers', key: `group-${groupId}`, groupId, answers: [] }
      groups.set(groupId, turn)
      turns.push(turn)
    }
    return turn
  }

  for (const message of messages) {
    if (message.role === 'user') {
      turns.push({ kind: 'user', key: message.id, message })
      continue
    }
    const group = groupFor(message.responseGroupId ?? message.id)
    group.answers.push({
      key: message.id,
      provider: message.provider ?? 'openai',
      model: message.model ?? '',
      text: message.content,
      status: 'done',
      message,
      ...(unsaved[message.id] ? { unsaved: true } : {})
    })
  }

  for (const stream of Object.values(streams)) {
    const group = groupFor(stream.responseGroupId)
    group.answers.push({
      key: stream.requestId,
      provider: stream.provider,
      model: stream.model,
      text: stream.text,
      status: stream.status,
      ...(stream.error ? { error: stream.error } : {})
    })
  }

  // Keep providers in a fixed order inside a block so tabs do not jump around.
  const order: Record<Provider, number> = { openai: 0, gemini: 1 }
  for (const group of groups.values())
    group.answers.sort((a, b) => order[a.provider] - order[b.provider])
  return turns
}
