import { randomUUID } from 'node:crypto'
import type { Session, SessionDetail, StorageStats } from '@shared/types'
import { AppException } from '@shared/errors'
import { LIMITS } from '@shared/constants'
import type { AttachmentService } from '../capture/AttachmentService'
import type { AttachmentStore, MessageStore, SessionStore } from '../database/types'
import { toRef } from '../database/types'

export const NEW_SESSION_TITLE = 'New conversation'

export interface SessionServiceDeps {
  sessions: SessionStore
  messages: MessageStore
  attachments: AttachmentStore
  attachmentService: AttachmentService
  /** Stops answers still streaming into a conversation, discarding what they would have saved. */
  cancelSession: (sessionId: string) => void
  screenshotsPath: string
}

/**
 * Conversation lifecycle and the history operations behind the Storage settings.
 *
 * A new conversation is only a local draft. It is written to Supabase when the first question is
 * sent, so abandoned captures never leave empty rows in the account.
 */
export class SessionService {
  private readonly drafts = new Map<string, Session>()

  constructor(private readonly deps: SessionServiceDeps) {}

  createDraft(): Session {
    const now = Date.now()
    const draft: Session = {
      id: randomUUID(),
      title: NEW_SESSION_TITLE,
      status: 'draft',
      createdAt: now,
      updatedAt: now
    }
    this.drafts.set(draft.id, draft)
    return draft
  }

  isDraft(id: string): boolean {
    return this.drafts.has(id)
  }

  consumeDraft(id: string): void {
    this.drafts.delete(id)
  }

  /** True for a local draft or a conversation stored in the account. */
  async exists(id: string): Promise<boolean> {
    return this.drafts.has(id) || (await this.deps.sessions.get(id)) !== null
  }

  async list(): Promise<Session[]> {
    return this.deps.sessions.listActive()
  }

  async get(id: string): Promise<SessionDetail> {
    const draft = this.drafts.get(id)
    if (draft) return { session: draft, messages: [], attachments: [] }

    const session = await this.deps.sessions.get(id)
    if (!session) throw new AppException('SESSION_NOT_FOUND', 'That conversation no longer exists.')
    const [messages, records] = await Promise.all([
      this.deps.messages.listBySession(id),
      this.deps.attachments.listBySession(id)
    ])

    // Screenshots that were never kept (history off) or never synced are gone after a restart.
    // Drop their records instead of showing broken thumbnails.
    const available = records.filter((r) => this.deps.attachmentService.isAvailable(r))
    for (const record of records) {
      if (!available.includes(record))
        void this.deps.attachments.delete(record.id).catch(() => undefined)
    }
    return { session, messages, attachments: available.map(toRef) }
  }

  async remove(id: string): Promise<void> {
    this.deps.cancelSession(id)
    if (this.drafts.delete(id)) {
      await this.deps.attachmentService.discardPendingForSession(id)
      return
    }
    await this.deps.attachmentService.deleteForSession(id)
    await this.deps.sessions.delete(id)
  }

  async clearAll(): Promise<void> {
    for (const session of await this.deps.sessions.listActive()) this.deps.cancelSession(session.id)
    await this.deps.attachmentService.deleteAllScreenshots()
    await this.deps.sessions.deleteAll()
  }

  /** Applies the retention setting to the whole account. Returns how many conversations were removed. */
  async purgeExpired(retentionDays: number, now = Date.now()): Promise<number> {
    if (retentionDays <= 0) return 0
    const cutoff = now - retentionDays * 24 * 60 * 60 * 1000
    const expired = await this.deps.sessions.listIdsOlderThan(cutoff)
    for (const id of expired) await this.remove(id)
    return expired.length
  }

  /** Forgets local drafts and pending captures, for example on sign-out. */
  resetLocalState(): void {
    this.drafts.clear()
    this.deps.attachmentService.wipeTemp()
  }

  async stats(): Promise<StorageStats> {
    const [sessions, files] = await Promise.all([
      this.deps.sessions.listActive(),
      this.deps.attachmentService.stats()
    ])
    return {
      sessions: sessions.length,
      screenshots: files.count,
      syncedScreenshots: files.synced,
      localScreenshotBytes: files.localBytes,
      screenshotsPath: this.deps.screenshotsPath
    }
  }

  /** Title for a conversation, derived from its first question. */
  static titleFrom(prompt: string): string {
    const firstLine = prompt.trim().split(/\r?\n/)[0] ?? ''
    const collapsed = firstLine.replace(/\s+/g, ' ')
    const max = Math.min(60, LIMITS.titleMaxChars)
    return collapsed.length > max
      ? `${collapsed.slice(0, max - 1).trimEnd()}…`
      : collapsed || NEW_SESSION_TITLE
  }
}
