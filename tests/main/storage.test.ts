import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionService } from '../../electron/main/session/SessionService'
import { fakeScreenshot, makeEnv, newId, USER_ID, type TestEnv } from './helpers'

let env: TestEnv
afterEach(() => env?.cleanup())

/** Creates a stored session with one sent screenshot, going through the real commit path. */
async function sentScreenshot(sessionId = newId()) {
  await env.account.sessionStore.create({ id: sessionId, title: 'Test' })
  const message = await env.account.messageStore.insert({
    id: newId(),
    sessionId,
    role: 'user',
    content: 'q',
    provider: null,
    model: null,
    responseGroupId: null,
    inputTokens: null,
    outputTokens: null
  })
  const preview = await env.attachmentService.createFromCapture(sessionId, await fakeScreenshot())
  const record = await env.attachmentService.commit(preview.id, sessionId, message.id)
  return { sessionId, message, record }
}

describe('AttachmentService: pending captures', () => {
  it('keeps a fresh capture local, with a preview and no database record', async () => {
    env = makeEnv()
    const sid = newId()
    const preview = await env.attachmentService.createFromCapture(sid, await fakeScreenshot())
    expect(preview.previewDataUrl.startsWith('data:image/jpeg;base64,')).toBe(true)
    expect(preview).toMatchObject({ sessionId: sid, messageId: null, mimeType: 'image/jpeg' })
    expect(JSON.stringify(preview)).not.toMatch(/filePath|storagePath|\\\\|\/tmp\//)
    expect(await env.account.attachmentStore.listAll()).toHaveLength(0)
    expect(env.remote.uploads).toHaveLength(0)
    expect((await env.attachmentService.getLatestPendingPreview())?.id).toBe(preview.id)
  })

  it('replaces the pending screenshot of a conversation when it is recaptured', async () => {
    env = makeEnv()
    const sid = newId()
    const first = await env.attachmentService.createFromCapture(
      sid,
      await fakeScreenshot('#111111')
    )
    const second = await env.attachmentService.createFromCapture(
      sid,
      await fakeScreenshot('#999999')
    )
    expect(env.attachmentService.getPending(first.id)).toBeUndefined()
    expect(env.attachmentService.getPending(second.id)).toBeDefined()
    expect(readdirSync(join(env.tempDir, 'pending'))).toEqual([`${second.id}.jpg`])
  })

  it('discards a pending screenshot and its file', async () => {
    env = makeEnv()
    const preview = await env.attachmentService.createFromCapture(newId(), await fakeScreenshot())
    await env.attachmentService.discardPending(preview.id)
    expect(env.attachmentService.getPending(preview.id)).toBeUndefined()
    expect(readdirSync(join(env.tempDir, 'pending'))).toEqual([])
    expect(await env.attachmentService.getLatestPendingPreview()).toBeNull()
  })
})

describe('AttachmentService: committing a sent screenshot', () => {
  it('stores it on this device under the account folder when history is on', async () => {
    env = makeEnv()
    const { record } = await sentScreenshot()
    expect(existsSync(join(env.persistentDir, USER_ID, `${record.id}.jpg`))).toBe(true)
    expect(record.storagePath).toBeNull()
    expect(env.remote.uploads).toHaveLength(0)
    expect(readdirSync(join(env.tempDir, 'pending'))).toEqual([])
  })

  it('uploads to the private per-user folder only when sync is enabled', async () => {
    env = makeEnv()
    env.flags.sync = true
    const { record, sessionId } = await sentScreenshot()
    expect(record.storagePath).toBe(`${USER_ID}/${sessionId}/${record.id}.jpg`)
    expect(env.remote.uploads).toEqual([record.storagePath])
  })

  it('keeps the screenshot on the device and tells the user when the upload fails', async () => {
    env = makeEnv()
    env.flags.sync = true
    env.remote.failUpload = true
    const { record } = await sentScreenshot()
    expect(record.storagePath).toBeNull()
    expect(env.notices.join(' ')).toMatch(/could not be synced/)
    expect(existsSync(join(env.persistentDir, USER_ID, `${record.id}.jpg`))).toBe(true)
  })

  it('uses temporary storage and never uploads when history is off', async () => {
    env = makeEnv()
    env.flags.saveHistory = false
    env.flags.sync = true // ignored without history
    const { record } = await sentScreenshot()
    expect(existsSync(join(env.tempDir, USER_ID, `${record.id}.jpg`))).toBe(true)
    expect(existsSync(join(env.persistentDir, USER_ID, `${record.id}.jpg`))).toBe(false)
    expect(env.remote.uploads).toHaveLength(0)
    expect(env.attachmentService.isAvailable(record)).toBe(true)
    env.attachmentService.wipeTemp() // what happens on quit and next start
    expect(env.attachmentService.isAvailable(record)).toBe(false)
  })

  it('refuses unknown screenshots and screenshots from another conversation', async () => {
    env = makeEnv()
    const preview = await env.attachmentService.createFromCapture(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      await fakeScreenshot()
    )
    await expect(env.attachmentService.commit(preview.id, newId(), newId())).rejects.toMatchObject({
      code: 'ATTACHMENT_NOT_FOUND'
    })
    await expect(env.attachmentService.commit(newId(), newId(), newId())).rejects.toMatchObject({
      code: 'ATTACHMENT_NOT_FOUND'
    })
  })

  it('cleans up and stays retryable when the record cannot be saved', async () => {
    env = makeEnv()
    env.flags.sync = true
    const sid = newId()
    const preview = await env.attachmentService.createFromCapture(sid, await fakeScreenshot())
    // No session exists in the account yet, so the insert fails like a foreign-key violation.
    await expect(env.attachmentService.commit(preview.id, sid, newId())).rejects.toBeDefined()
    expect(env.attachmentService.getPending(preview.id)).toBeDefined()
    expect(existsSync(join(env.persistentDir, USER_ID, `${preview.id}.jpg`))).toBe(false)
    expect(env.remote.removed).toEqual([`${USER_ID}/${sid}/${preview.id}.jpg`])
  })
})

describe('AttachmentService: reading', () => {
  it('reads from the local copy and returns base64 for providers', async () => {
    env = makeEnv()
    const { record } = await sentScreenshot()
    const image = await env.attachmentService.readImage(record.id)
    expect(image?.mimeType).toBe('image/jpeg')
    expect(Buffer.from(image?.base64 ?? '', 'base64').length).toBeGreaterThan(100)
    expect(await env.attachmentService.getImageDataUrl(record.id, 'full')).toMatch(
      /^data:image\/jpeg;base64,/
    )
    expect(await env.attachmentService.getImageDataUrl(record.id, 'preview')).toMatch(
      /^data:image\/jpeg;base64,/
    )
  })

  it('downloads a synced screenshot on a device that does not have it, and caches it', async () => {
    env = makeEnv()
    env.flags.sync = true
    const { record } = await sentScreenshot()
    const local = join(env.persistentDir, USER_ID, `${record.id}.jpg`)
    // Simulate another device: the file is not here, but the Storage object is.
    const { rmSync } = await import('node:fs')
    rmSync(local)
    expect(env.attachmentService.isAvailable(record)).toBe(true)
    const image = await env.attachmentService.readImage(record.id)
    expect(image).not.toBeNull()
    expect(existsSync(local)).toBe(true)
  })

  it('returns null, not an error, when no copy exists anywhere', async () => {
    env = makeEnv()
    const { record } = await sentScreenshot()
    const { rmSync } = await import('node:fs')
    rmSync(join(env.persistentDir, USER_ID, `${record.id}.jpg`))
    expect(await env.attachmentService.readImage(record.id)).toBeNull()
    expect(await env.attachmentService.readImage(newId())).toBeNull()
    await expect(env.attachmentService.getImageDataUrl(record.id, 'full')).rejects.toMatchObject({
      code: 'ATTACHMENT_NOT_FOUND'
    })
  })

  it('treats ids that are not UUIDs as unavailable, so an id can never act as a path', async () => {
    env = makeEnv()
    const bogus = {
      id: '../../etc/passwd',
      sessionId: 's',
      messageId: null,
      mimeType: 'image/jpeg',
      width: 1,
      height: 1,
      createdAt: 0,
      storagePath: null
    }
    expect(env.attachmentService.isAvailable(bogus)).toBe(false)
  })

  it('refuses to work without a valid signed-in user id', async () => {
    env = makeEnv()
    env.flags.userId = '../escape'
    await expect(
      env.attachmentService
        .createFromCapture(newId(), await fakeScreenshot())
        .then((p) => env.attachmentService.commit(p.id, p.sessionId, newId()))
    ).rejects.toMatchObject({ code: 'AUTH_REQUIRED' })
  })
})

describe('AttachmentService: deletion', () => {
  it('deletes local files and synced objects for a conversation', async () => {
    env = makeEnv()
    env.flags.sync = true
    const { sessionId, record } = await sentScreenshot()
    await env.attachmentService.deleteForSession(sessionId)
    expect(existsSync(join(env.persistentDir, USER_ID, `${record.id}.jpg`))).toBe(false)
    expect(env.remote.objects.size).toBe(0)
  })

  it('deletes nothing when the synced objects cannot be removed', async () => {
    env = makeEnv()
    env.flags.sync = true
    const { sessionId, record } = await sentScreenshot()
    env.remote.failRemove = true
    await expect(env.attachmentService.deleteForSession(sessionId)).rejects.toMatchObject({
      code: 'STORAGE_FAILED'
    })
    expect(existsSync(join(env.persistentDir, USER_ID, `${record.id}.jpg`))).toBe(true)
    expect(env.remote.objects.size).toBe(1)
  })

  it('deleteAllScreenshots removes every file, object and record but keeps messages', async () => {
    env = makeEnv()
    env.flags.sync = true
    await sentScreenshot()
    await sentScreenshot()
    await env.attachmentService.deleteAllScreenshots()
    expect(await env.account.attachmentStore.listAll()).toHaveLength(0)
    expect(env.remote.objects.size).toBe(0)
    expect(readdirSync(join(env.persistentDir, USER_ID))).toEqual([])
    expect(env.account.messages).toHaveLength(2)
  })

  it('reports storage statistics', async () => {
    env = makeEnv()
    env.flags.sync = true
    await sentScreenshot()
    env.flags.sync = false
    await sentScreenshot()
    const stats = await env.attachmentService.stats()
    expect(stats.count).toBe(2)
    expect(stats.synced).toBe(1)
    expect(stats.localBytes).toBeGreaterThan(0)
  })
})

describe('SessionService', () => {
  it('keeps new conversations as local drafts, hidden from history', async () => {
    env = makeEnv()
    const draft = env.sessionService.createDraft()
    expect(draft.status).toBe('draft')
    expect(env.sessionService.isDraft(draft.id)).toBe(true)
    expect(await env.sessionService.exists(draft.id)).toBe(true)
    expect(await env.sessionService.list()).toEqual([])
    expect(env.account.sessions.size).toBe(0)
    expect((await env.sessionService.get(draft.id)).messages).toEqual([])
  })

  it('removes a draft together with its pending screenshot, without touching the cloud', async () => {
    env = makeEnv()
    const draft = env.sessionService.createDraft()
    const preview = await env.attachmentService.createFromCapture(draft.id, await fakeScreenshot())
    await env.sessionService.remove(draft.id)
    expect(env.sessionService.isDraft(draft.id)).toBe(false)
    expect(env.attachmentService.getPending(preview.id)).toBeUndefined()
    expect(env.cancelled).toContain(draft.id)
  })

  it('loads a stored conversation with messages and only the screenshots that are still available', async () => {
    env = makeEnv()
    const { sessionId, record } = await sentScreenshot()
    const detail = await env.sessionService.get(sessionId)
    expect(detail.messages).toHaveLength(1)
    expect(detail.attachments.map((a) => a.id)).toEqual([record.id])
    expect(JSON.stringify(detail)).not.toMatch(/storagePath|filePath/)

    const { rmSync } = await import('node:fs')
    rmSync(join(env.persistentDir, USER_ID, `${record.id}.jpg`))
    const after = await env.sessionService.get(sessionId)
    expect(after.attachments).toEqual([])
    await new Promise((r) => setTimeout(r, 10))
    expect(await env.account.attachmentStore.get(record.id)).toBeNull() // dead record cleaned up lazily
  })

  it('fails clearly for a conversation that does not exist', async () => {
    env = makeEnv()
    await expect(env.sessionService.get(newId())).rejects.toMatchObject({
      code: 'SESSION_NOT_FOUND'
    })
  })

  it('deletes a conversation with its messages, screenshots and synced objects', async () => {
    env = makeEnv()
    env.flags.sync = true
    const { sessionId } = await sentScreenshot()
    await env.sessionService.remove(sessionId)
    expect(env.account.sessions.size).toBe(0)
    expect(env.account.messages).toHaveLength(0)
    expect(env.account.attachments.size).toBe(0)
    expect(env.remote.objects.size).toBe(0)
    expect(env.cancelled).toContain(sessionId)
  })

  it('keeps the conversation if its synced screenshots cannot be deleted', async () => {
    env = makeEnv()
    env.flags.sync = true
    const { sessionId } = await sentScreenshot()
    env.remote.failRemove = true
    await expect(env.sessionService.remove(sessionId)).rejects.toMatchObject({
      code: 'STORAGE_FAILED'
    })
    expect(env.account.sessions.has(sessionId)).toBe(true)
  })

  it('clears all history', async () => {
    env = makeEnv()
    env.flags.sync = true
    await sentScreenshot()
    await sentScreenshot()
    await env.sessionService.clearAll()
    expect(env.account.sessions.size).toBe(0)
    expect(env.remote.objects.size).toBe(0)
  })

  it('applies the retention window to the whole account', async () => {
    env = makeEnv()
    const old = newId()
    const recent = newId()
    await env.account.sessionStore.create({ id: old, title: 'old' })
    await env.account.sessionStore.create({ id: recent, title: 'recent' })
    const day = 24 * 60 * 60 * 1000
    const base = env.account.sessions.get(recent)?.updatedAt ?? 0
    env.account.sessions.get(old)!.updatedAt = base - 40 * day
    expect(await env.sessionService.purgeExpired(30, base)).toBe(1)
    expect([...env.account.sessions.keys()]).toEqual([recent])
    expect(await env.sessionService.purgeExpired(0, base + 1000 * day)).toBe(0)
  })

  it('forgets local drafts and pending captures on sign-out', async () => {
    env = makeEnv()
    const draft = env.sessionService.createDraft()
    const preview = await env.attachmentService.createFromCapture(draft.id, await fakeScreenshot())
    env.sessionService.resetLocalState()
    expect(env.sessionService.isDraft(draft.id)).toBe(false)
    expect(env.attachmentService.getPending(preview.id)).toBeUndefined()
    expect(existsSync(env.tempDir)).toBe(false)
  })

  it('derives short single-line titles from the first question', () => {
    expect(SessionService.titleFrom('  What is\nwrong here?  ')).toBe('What is')
    expect(SessionService.titleFrom('x'.repeat(200)).length).toBeLessThanOrEqual(60)
    expect(SessionService.titleFrom('   ')).toBe('New conversation')
  })
})
