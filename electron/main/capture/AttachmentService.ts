import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { copyFile, readFile, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import type { AttachmentPreview } from '@shared/types'
import { AppException } from '@shared/errors'
import type { AttachmentRecord, AttachmentStore } from '../database/types'
import { toRef } from '../database/types'
import type { Logger } from '../logging/Logger'
import type { NormalizedImage } from '../ai/types'
import { screenshotPath, type RemoteScreenshots } from '../cloud/ScreenshotStorage'
import type { ImageProcessor, ProcessedImage } from './ImageProcessor'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A screenshot that has been captured but not yet sent. It lives on this device only. */
export interface PendingAttachment {
  id: string
  sessionId: string
  filePath: string
  mimeType: string
  width: number
  height: number
  createdAt: number
}

export interface AttachmentServiceDeps {
  attachments: AttachmentStore
  remote: RemoteScreenshots
  processor: ImageProcessor
  /** Screenshots kept on this device when history is enabled. One sub-folder per account. */
  persistentDir: string
  /** Pending captures, plus sent screenshots when history is disabled. Wiped on start and quit. */
  tempDir: string
  /** The signed-in user's ID. Throws AUTH_REQUIRED when nobody is signed in. */
  getUserId: () => string
  saveHistory: () => boolean
  syncToCloud: () => boolean
  logger: Logger
  /** Surfaces a non-fatal problem, such as a failed upload, to the user. */
  notify?: (message: string) => void
}

/**
 * Owns every screenshot. A capture is held locally as "pending" until the user sends a question.
 * Only then does it become a database record, and, if the user enabled sync, an object in their
 * private Supabase Storage folder. The renderer only ever sees attachment IDs and previews;
 * file paths and storage paths stay inside this class and the main process.
 */
export class AttachmentService {
  private readonly pending = new Map<string, PendingAttachment>()
  private latestPendingId: string | null = null

  constructor(private readonly deps: AttachmentServiceDeps) {}

  // ---------------------------------------------------------------- pending captures

  async createFromCapture(sessionId: string, image: ProcessedImage): Promise<AttachmentPreview> {
    // A conversation holds at most one screenshot waiting to be sent; a new capture replaces it.
    await this.discardPendingForSession(sessionId)

    const id = randomUUID()
    const dir = join(this.deps.tempDir, 'pending')
    mkdirSync(dir, { recursive: true })
    const filePath = join(dir, `${id}.jpg`)
    await writeFile(filePath, image.buffer, { mode: 0o600 })

    const pending: PendingAttachment = {
      id,
      sessionId,
      filePath,
      mimeType: image.mimeType,
      width: image.width,
      height: image.height,
      createdAt: Date.now()
    }
    this.pending.set(id, pending)
    this.latestPendingId = id
    return this.pendingPreview(pending, image.buffer)
  }

  getPending(id: string): PendingAttachment | undefined {
    return this.pending.get(id)
  }

  /** The most recent capture that has not been sent or discarded, for a window that just opened. */
  async getLatestPendingPreview(): Promise<AttachmentPreview | null> {
    const pending = this.latestPendingId ? this.pending.get(this.latestPendingId) : undefined
    if (!pending) return null
    return this.pendingPreview(pending, await readFile(pending.filePath))
  }

  async discardPending(id: string): Promise<void> {
    const pending = this.pending.get(id)
    if (!pending) return
    this.pending.delete(id)
    if (this.latestPendingId === id) this.latestPendingId = null
    await this.unlinkQuietly(pending.filePath)
  }

  async discardPendingForSession(sessionId: string): Promise<void> {
    for (const pending of [...this.pending.values()]) {
      if (pending.sessionId === sessionId) await this.discardPending(pending.id)
    }
  }

  // ---------------------------------------------------------------- sending

  /**
   * Turns a pending capture into a stored attachment of `messageId`. The file moves to its final
   * folder, is uploaded when sync is on (a failed upload is reported but not fatal), and a database
   * record is created.
   */
  async commit(id: string, sessionId: string, messageId: string): Promise<AttachmentRecord> {
    const pending = this.pending.get(id)
    if (!pending || pending.sessionId !== sessionId) {
      throw new AppException(
        'ATTACHMENT_NOT_FOUND',
        'That screenshot is no longer available. Capture it again.'
      )
    }
    const userId = this.userDir()
    const keep = this.deps.saveHistory()
    const destination = join(
      keep ? this.deps.persistentDir : this.deps.tempDir,
      userId,
      `${id}.jpg`
    )
    mkdirSync(dirname(destination), { recursive: true })
    // Copy rather than move: the pending file must survive until the record exists, so a failed
    // attempt can simply be retried.
    await copyFile(pending.filePath, destination)

    let storagePath: string | null = null
    try {
      if (keep && this.deps.syncToCloud()) {
        try {
          storagePath = screenshotPath(userId, sessionId, id)
          await this.deps.remote.upload(storagePath, await readFile(destination), pending.mimeType)
        } catch (error) {
          storagePath = null
          this.deps.logger.warn('Screenshot upload failed; keeping it on this device only', error)
          this.deps.notify?.(
            'The screenshot could not be synced and is stored on this device only.'
          )
        }
      }

      const record = await this.deps.attachments.insert({
        id,
        sessionId,
        messageId,
        mimeType: pending.mimeType,
        width: pending.width,
        height: pending.height,
        storagePath
      })
      this.pending.delete(id)
      if (this.latestPendingId === id) this.latestPendingId = null
      await this.unlinkQuietly(pending.filePath)
      return record
    } catch (error) {
      // Undo the partial work so nothing is left behind without a record.
      await this.unlinkQuietly(destination)
      if (storagePath) await this.deps.remote.remove([storagePath]).catch(() => undefined)
      throw error
    }
  }

  // ---------------------------------------------------------------- reading

  /** Loads a screenshot for a provider request. Returns null when no copy can be found. */
  async readImage(id: string): Promise<NormalizedImage | null> {
    const found = await this.load(id)
    return found
      ? { attachmentId: id, mimeType: found.mimeType, base64: found.buffer.toString('base64') }
      : null
  }

  async getImageDataUrl(id: string, variant: 'preview' | 'full'): Promise<string> {
    const found = await this.load(id)
    if (!found)
      throw new AppException('ATTACHMENT_NOT_FOUND', 'That screenshot is no longer available.')
    if (variant === 'preview') return this.deps.processor.toPreviewDataUrl(found.buffer)
    return `data:${found.mimeType};base64,${found.buffer.toString('base64')}`
  }

  /** True when a screenshot can still be shown: a local copy exists or it was synced. */
  isAvailable(record: AttachmentRecord): boolean {
    return record.storagePath !== null || this.findLocal(record.id) !== null
  }

  // ---------------------------------------------------------------- deletion

  /**
   * Deletes the screenshots of one conversation, locally and in Storage. Remote objects go first:
   * if they cannot be removed the error propagates and nothing is deleted, so no synced image is
   * ever left behind without a record pointing at it.
   */
  async deleteForSession(sessionId: string): Promise<void> {
    await this.discardPendingForSession(sessionId)
    await this.deleteRecords(await this.deps.attachments.listBySession(sessionId))
  }

  /** Deletes every screenshot of the signed-in account. Conversation text is kept. */
  async deleteAllScreenshots(): Promise<void> {
    for (const pending of [...this.pending.values()]) await this.discardPending(pending.id)
    const records = await this.deps.attachments.listAll()
    await this.deleteRecords(records)
    await this.deps.attachments.deleteAll()
  }

  private async deleteRecords(records: AttachmentRecord[]): Promise<void> {
    await this.deps.remote.remove(records.flatMap((r) => (r.storagePath ? [r.storagePath] : [])))
    for (const record of records) {
      const local = this.findLocal(record.id)
      if (local) await this.unlinkQuietly(local)
    }
  }

  // ---------------------------------------------------------------- housekeeping

  wipeTemp(): void {
    rmSync(this.deps.tempDir, { recursive: true, force: true })
    this.pending.clear()
    this.latestPendingId = null
  }

  async stats(): Promise<{ count: number; synced: number; localBytes: number }> {
    const records = await this.deps.attachments.listAll()
    let localBytes = 0
    for (const record of records) {
      const local = this.findLocal(record.id)
      if (local) localBytes += statSync(local).size
    }
    return {
      count: records.length,
      synced: records.filter((r) => r.storagePath).length,
      localBytes
    }
  }

  // ---------------------------------------------------------------- internals

  private async load(id: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
    const pending = this.pending.get(id)
    if (pending) return { buffer: await readFile(pending.filePath), mimeType: pending.mimeType }

    const record = await this.deps.attachments.get(id)
    if (!record) return null

    const local = this.findLocal(id)
    if (local) {
      try {
        return { buffer: await readFile(local), mimeType: record.mimeType }
      } catch {
        // Fall through to the cloud copy.
      }
    }
    if (!record.storagePath) return null

    try {
      const buffer = await this.deps.remote.download(record.storagePath)
      if (this.deps.saveHistory()) {
        const cache = join(this.deps.persistentDir, this.userDir(), `${id}.jpg`)
        mkdirSync(dirname(cache), { recursive: true })
        await writeFile(cache, buffer, { mode: 0o600 })
      }
      return { buffer, mimeType: record.mimeType }
    } catch (error) {
      this.deps.logger.warn('Could not download a synced screenshot', error)
      return null
    }
  }

  /** Looks for a screenshot in this account's persistent folder, then its temporary one. */
  private findLocal(id: string): string | null {
    if (!UUID.test(id)) return null
    const userId = this.userDir()
    for (const root of [this.deps.persistentDir, this.deps.tempDir]) {
      const candidate = join(root, userId, `${id}.jpg`)
      if (this.isManagedPath(candidate) && existsSync(candidate)) return candidate
    }
    return null
  }

  /** The account's folder name. Validated so an ID can never act as a path. */
  private userDir(): string {
    const userId = this.deps.getUserId()
    if (!UUID.test(userId)) throw new AppException('AUTH_REQUIRED', 'Sign in to continue.')
    return userId
  }

  private async pendingPreview(
    pending: PendingAttachment,
    buffer: Buffer
  ): Promise<AttachmentPreview> {
    return {
      ...toRef({
        id: pending.id,
        sessionId: pending.sessionId,
        messageId: null,
        mimeType: pending.mimeType,
        width: pending.width,
        height: pending.height,
        createdAt: pending.createdAt,
        storagePath: null
      }),
      previewDataUrl: await this.deps.processor.toPreviewDataUrl(buffer)
    }
  }

  private async unlinkQuietly(filePath: string): Promise<void> {
    if (!this.isManagedPath(filePath)) {
      this.deps.logger.warn('Refused to delete a file outside the managed screenshot folders')
      return
    }
    try {
      await unlink(filePath)
    } catch {
      // Already gone.
    }
  }

  private isManagedPath(filePath: string): boolean {
    const target = resolve(filePath)
    return [this.deps.persistentDir, this.deps.tempDir].some((dir) =>
      target.startsWith(resolve(dir) + sep)
    )
  }
}
