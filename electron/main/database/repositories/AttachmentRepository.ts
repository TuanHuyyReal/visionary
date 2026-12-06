import type { SupabaseService } from '../../cloud/SupabaseService'
import { cloudException, unwrap } from '../../cloud/errors'
import type { AttachmentRecord, AttachmentStore, NewAttachment } from '../types'
import { toAttachment, type AttachmentRow } from './mappers'

const NIL_UUID = '00000000-0000-0000-0000-000000000000'

export class AttachmentRepository implements AttachmentStore {
  constructor(private readonly cloud: SupabaseService) {}

  async insert(attachment: NewAttachment): Promise<AttachmentRecord> {
    await this.cloud.requireUserId()
    const row = unwrap(
      await this.cloud
        .client()
        .from('attachments')
        .insert({
          id: attachment.id,
          session_id: attachment.sessionId,
          message_id: attachment.messageId,
          mime_type: attachment.mimeType,
          width: attachment.width,
          height: attachment.height,
          storage_path: attachment.storagePath
        })
        .select()
        .single<AttachmentRow>(),
      'The screenshot record could not be saved.'
    )
    return toAttachment(row)
  }

  async get(id: string): Promise<AttachmentRecord | null> {
    await this.cloud.requireUserId()
    const row = unwrap(
      await this.cloud
        .client()
        .from('attachments')
        .select('*')
        .eq('id', id)
        .maybeSingle<AttachmentRow>()
    )
    return row ? toAttachment(row) : null
  }

  async listBySession(sessionId: string): Promise<AttachmentRecord[]> {
    await this.cloud.requireUserId()
    const rows = unwrap(
      await this.cloud
        .client()
        .from('attachments')
        .select('*')
        .eq('session_id', sessionId)
        .order('created_at', { ascending: true })
        .returns<AttachmentRow[]>()
    )
    return rows.map(toAttachment)
  }

  async listAll(): Promise<AttachmentRecord[]> {
    await this.cloud.requireUserId()
    const rows = unwrap(
      await this.cloud
        .client()
        .from('attachments')
        .select('*')
        .limit(10_000)
        .returns<AttachmentRow[]>()
    )
    return rows.map(toAttachment)
  }

  async delete(id: string): Promise<void> {
    await this.cloud.requireUserId()
    const { error } = await this.cloud.client().from('attachments').delete().eq('id', id)
    if (error) throw cloudException(error)
  }

  async deleteAll(): Promise<void> {
    await this.cloud.requireUserId()
    const { error } = await this.cloud.client().from('attachments').delete().neq('id', NIL_UUID)
    if (error) throw cloudException(error)
  }
}
