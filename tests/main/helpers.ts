import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import type { ChatMessage, Session } from '@shared/types'
import { AppException } from '@shared/errors'
import { AttachmentService } from '../../electron/main/capture/AttachmentService'
import { ImageProcessor } from '../../electron/main/capture/ImageProcessor'
import type { RemoteScreenshots } from '../../electron/main/cloud/ScreenshotStorage'
import type {
  AttachmentRecord,
  AttachmentStore,
  MessageStore,
  NewAttachment,
  NewMessage,
  SessionStore
} from '../../electron/main/database/types'
import { Logger } from '../../electron/main/logging/Logger'
import { SessionService } from '../../electron/main/session/SessionService'

export const USER_ID = '11111111-1111-4111-8111-111111111111'

/**
 * One in-memory "account" that behaves like the Supabase schema: messages need an existing
 * session, deleting a session removes its messages and attachments, deleting a message detaches
 * its attachments. Only used by tests; production code talks to Supabase.
 */
export class InMemoryAccount {
  sessions = new Map<string, Session>()
  messages: ChatMessage[] = []
  attachments = new Map<string, AttachmentRecord>()
  /** Set to make every call fail, like a lost connection. */
  offline = false
  private tick = 1_700_000_000_000

  private guard(): void {
    if (this.offline)
      throw new AppException('CLOUD_UNAVAILABLE', 'Could not reach Supabase.', { retryable: true })
  }
  private now(): number {
    return (this.tick += 1000)
  }

  sessionStore: SessionStore = {
    create: async ({ id, title }) => {
      this.guard()
      const now = this.now()
      const session: Session = { id, title, status: 'active', createdAt: now, updatedAt: now }
      this.sessions.set(id, session)
      return { ...session }
    },
    get: async (id) => {
      this.guard()
      const s = this.sessions.get(id)
      return s ? { ...s } : null
    },
    listActive: async () => {
      this.guard()
      return [...this.sessions.values()]
        .filter((s) => s.status === 'active')
        .sort((a, b) => b.updatedAt - a.updatedAt)
    },
    delete: async (id) => {
      this.guard()
      this.sessions.delete(id)
      this.messages = this.messages.filter((m) => m.sessionId !== id)
      for (const [aid, a] of this.attachments) if (a.sessionId === id) this.attachments.delete(aid)
    },
    deleteAll: async () => {
      this.guard()
      this.sessions.clear()
      this.messages = []
      this.attachments.clear()
    },
    listIdsOlderThan: async (cutoff) => {
      this.guard()
      return [...this.sessions.values()].filter((s) => s.updatedAt < cutoff).map((s) => s.id)
    }
  }

  messageStore: MessageStore = {
    insert: async (m: NewMessage) => {
      this.guard()
      const session = this.sessions.get(m.sessionId)
      if (!session) throw new AppException('DATABASE', 'The message could not be saved.')
      const message: ChatMessage = { ...m, createdAt: this.now() }
      this.messages.push(message)
      session.updatedAt = message.createdAt
      return { ...message }
    },
    listBySession: async (sessionId) => {
      this.guard()
      return this.messages.filter((m) => m.sessionId === sessionId).map((m) => ({ ...m }))
    },
    countBySession: async (sessionId) => {
      this.guard()
      return this.messages.filter((m) => m.sessionId === sessionId).length
    },
    delete: async (id) => {
      this.guard()
      this.messages = this.messages.filter((m) => m.id !== id)
      for (const a of this.attachments.values()) if (a.messageId === id) a.messageId = null
    }
  }

  attachmentStore: AttachmentStore = {
    insert: async (a: NewAttachment) => {
      this.guard()
      if (!this.sessions.has(a.sessionId))
        throw new AppException('DATABASE', 'The screenshot record could not be saved.')
      const record: AttachmentRecord = { ...a, createdAt: this.now() }
      this.attachments.set(a.id, record)
      return { ...record }
    },
    get: async (id) => {
      this.guard()
      const a = this.attachments.get(id)
      return a ? { ...a } : null
    },
    listBySession: async (sessionId) => {
      this.guard()
      return [...this.attachments.values()]
        .filter((a) => a.sessionId === sessionId)
        .map((a) => ({ ...a }))
    },
    listAll: async () => {
      this.guard()
      return [...this.attachments.values()].map((a) => ({ ...a }))
    },
    delete: async (id) => {
      this.guard()
      this.attachments.delete(id)
    },
    deleteAll: async () => {
      this.guard()
      this.attachments.clear()
    }
  }
}

export class InMemoryRemote implements RemoteScreenshots {
  objects = new Map<string, Buffer>()
  failUpload = false
  failRemove = false
  uploads: string[] = []
  removed: string[] = []

  async upload(path: string, data: Buffer): Promise<void> {
    if (this.failUpload)
      throw new AppException('STORAGE_FAILED', 'The screenshot could not be uploaded.')
    this.uploads.push(path)
    this.objects.set(path, data)
  }
  async download(path: string): Promise<Buffer> {
    const data = this.objects.get(path)
    if (!data) throw new AppException('STORAGE_FAILED', 'The screenshot could not be downloaded.')
    return data
  }
  async remove(paths: string[]): Promise<void> {
    if (this.failRemove)
      throw new AppException('STORAGE_FAILED', 'Synced screenshots could not be deleted.')
    for (const p of paths) {
      this.objects.delete(p)
      this.removed.push(p)
    }
  }
}

export interface TestEnv {
  dir: string
  account: InMemoryAccount
  remote: InMemoryRemote
  processor: ImageProcessor
  attachmentService: AttachmentService
  sessionService: SessionService
  persistentDir: string
  tempDir: string
  flags: { saveHistory: boolean; sync: boolean; userId: string }
  notices: string[]
  cancelled: string[]
  cleanup(): void
}

export function makeEnv(): TestEnv {
  const dir = mkdtempSync(join(tmpdir(), 'visionary-test-'))
  const account = new InMemoryAccount()
  const remote = new InMemoryRemote()
  const processor = new ImageProcessor()
  const persistentDir = join(dir, 'screenshots')
  const tempDir = join(dir, 'tmp')
  const flags = { saveHistory: true, sync: false, userId: USER_ID }
  const notices: string[] = []
  const cancelled: string[] = []
  const attachmentService = new AttachmentService({
    attachments: account.attachmentStore,
    remote,
    processor,
    persistentDir,
    tempDir,
    getUserId: () => flags.userId,
    saveHistory: () => flags.saveHistory,
    syncToCloud: () => flags.sync,
    logger: new Logger(null, false),
    notify: (m) => notices.push(m)
  })
  const sessionService = new SessionService({
    sessions: account.sessionStore,
    messages: account.messageStore,
    attachments: account.attachmentStore,
    attachmentService,
    cancelSession: (id) => cancelled.push(id),
    screenshotsPath: persistentDir
  })
  return {
    dir,
    account,
    remote,
    processor,
    attachmentService,
    sessionService,
    persistentDir,
    tempDir,
    flags,
    notices,
    cancelled,
    cleanup: () => rmSync(dir, { recursive: true, force: true })
  }
}

export const newId = () => randomUUID()

/** A solid-colour PNG, useful as a fake screen capture. */
export async function solidPng(width: number, height: number, color = '#3355aa'): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer()
}

/** Left half red, right half blue. Cropping the right half must yield blue. */
export async function splitPng(width: number, height: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3
      const left = x < width / 2
      raw[i] = left ? 255 : 0
      raw[i + 1] = 0
      raw[i + 2] = left ? 0 : 255
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer()
}

/** A processed screenshot of the given colour, as produced by ImageProcessor. */
export async function fakeScreenshot(color = '#aa3355') {
  const buffer = await sharp({ create: { width: 64, height: 32, channels: 3, background: color } })
    .jpeg()
    .toBuffer()
  return { buffer, mimeType: 'image/jpeg' as const, width: 64, height: 32 }
}
