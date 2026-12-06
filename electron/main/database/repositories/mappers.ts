import type { ChatMessage, Session } from '@shared/types'
import type { AttachmentRecord } from '../types'

export interface SessionRow {
  id: string
  title: string
  status: 'active' | 'archived'
  created_at: string
  updated_at: string
}

export interface MessageRow {
  id: string
  session_id: string
  role: 'user' | 'assistant'
  content: string
  provider: 'openai' | 'gemini' | null
  model: string | null
  response_group_id: string | null
  input_tokens: number | null
  output_tokens: number | null
  created_at: string
}

export interface AttachmentRow {
  id: string
  session_id: string
  message_id: string | null
  mime_type: string
  width: number
  height: number
  storage_path: string | null
  created_at: string
}

export const toSession = (row: SessionRow): Session => ({
  id: row.id,
  title: row.title,
  status: row.status,
  createdAt: Date.parse(row.created_at),
  updatedAt: Date.parse(row.updated_at)
})

export const toMessage = (row: MessageRow): ChatMessage => ({
  id: row.id,
  sessionId: row.session_id,
  role: row.role,
  content: row.content,
  provider: row.provider,
  model: row.model,
  responseGroupId: row.response_group_id,
  inputTokens: row.input_tokens,
  outputTokens: row.output_tokens,
  createdAt: Date.parse(row.created_at)
})

export const toAttachment = (row: AttachmentRow): AttachmentRecord => ({
  id: row.id,
  sessionId: row.session_id,
  messageId: row.message_id,
  mimeType: row.mime_type,
  width: row.width,
  height: row.height,
  storagePath: row.storage_path,
  createdAt: Date.parse(row.created_at)
})
