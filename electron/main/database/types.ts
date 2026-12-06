import type { AttachmentRef, ChatMessage, Session } from '@shared/types'

/** The full record. `storagePath` (the Supabase Storage object) never leaves the main process. */
export interface AttachmentRecord extends AttachmentRef {
  storagePath: string | null
}

export type NewMessage = Omit<ChatMessage, 'createdAt'>
export type NewAttachment = Omit<AttachmentRecord, 'createdAt'>

export const toRef = ({ storagePath: _storagePath, ...ref }: AttachmentRecord): AttachmentRef => ref

/**
 * Storage contracts for conversations. The production implementations talk to Supabase through
 * the signed-in user's JWT; tests use in-memory versions of the same interfaces.
 */
export interface SessionStore {
  create(input: { id: string; title: string }): Promise<Session>
  get(id: string): Promise<Session | null>
  /** Newest first. */
  listActive(): Promise<Session[]>
  delete(id: string): Promise<void>
  deleteAll(): Promise<void>
  listIdsOlderThan(cutoffMs: number): Promise<string[]>
}

export interface MessageStore {
  insert(message: NewMessage): Promise<ChatMessage>
  /** Oldest first, in insertion order. */
  listBySession(sessionId: string): Promise<ChatMessage[]>
  countBySession(sessionId: string): Promise<number>
  delete(id: string): Promise<void>
}

export interface AttachmentStore {
  insert(attachment: NewAttachment): Promise<AttachmentRecord>
  get(id: string): Promise<AttachmentRecord | null>
  listBySession(sessionId: string): Promise<AttachmentRecord[]>
  listAll(): Promise<AttachmentRecord[]>
  delete(id: string): Promise<void>
  deleteAll(): Promise<void>
}
