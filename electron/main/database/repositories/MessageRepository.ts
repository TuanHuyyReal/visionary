import type { ChatMessage } from '@shared/types'
import type { SupabaseService } from '../../cloud/SupabaseService'
import { cloudException, unwrap } from '../../cloud/errors'
import type { MessageStore, NewMessage } from '../types'
import { toMessage, type MessageRow } from './mappers'

const PAGE = 1000

export class MessageRepository implements MessageStore {
  constructor(private readonly cloud: SupabaseService) {}

  /** The database trigger bumps the session's updated_at as part of the same insert. */
  async insert(message: NewMessage): Promise<ChatMessage> {
    await this.cloud.requireUserId()
    const row = unwrap(
      await this.cloud
        .client()
        .from('messages')
        .insert({
          id: message.id,
          session_id: message.sessionId,
          role: message.role,
          content: message.content,
          provider: message.provider,
          model: message.model,
          response_group_id: message.responseGroupId,
          input_tokens: message.inputTokens,
          output_tokens: message.outputTokens
        })
        .select()
        .single<MessageRow>(),
      'The message could not be saved.'
    )
    return toMessage(row)
  }

  async listBySession(sessionId: string): Promise<ChatMessage[]> {
    await this.cloud.requireUserId()
    const all: ChatMessage[] = []
    for (let from = 0; ; from += PAGE) {
      const rows = unwrap(
        await this.cloud
          .client()
          .from('messages')
          .select('*')
          .eq('session_id', sessionId)
          .order('seq', { ascending: true })
          .range(from, from + PAGE - 1)
          .returns<MessageRow[]>()
      )
      all.push(...rows.map(toMessage))
      if (rows.length < PAGE) return all
    }
  }

  async countBySession(sessionId: string): Promise<number> {
    await this.cloud.requireUserId()
    const { count, error } = await this.cloud
      .client()
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('session_id', sessionId)
    if (error) throw cloudException(error)
    return count ?? 0
  }

  async delete(id: string): Promise<void> {
    await this.cloud.requireUserId()
    const { error } = await this.cloud.client().from('messages').delete().eq('id', id)
    if (error) throw cloudException(error)
  }
}
