import { afterEach, describe, expect, it } from 'vitest'
import { AuthService } from '../../electron/main/auth/AuthService'
import { resolveSupabaseConfig } from '../../electron/main/cloud/config'
import { SupabaseScreenshotStorage } from '../../electron/main/cloud/ScreenshotStorage'
import { SupabaseService } from '../../electron/main/cloud/SupabaseService'
import { AttachmentRepository } from '../../electron/main/database/repositories/AttachmentRepository'
import { MessageRepository } from '../../electron/main/database/repositories/MessageRepository'
import { SessionRepository } from '../../electron/main/database/repositories/SessionRepository'
import { Logger } from '../../electron/main/logging/Logger'
import {
  ACCESS_TOKEN,
  ANON_KEY,
  FakeSupabase,
  SESSION_KEY,
  makeCloud,
  memoryStorage,
  sessionPayload,
  userObject
} from './fakeServer'
import { USER_ID, newId } from './helpers'

const disposables: SupabaseService[] = []
afterEach(async () => {
  while (disposables.length) await disposables.pop()?.dispose()
})
function setup(options: { signedIn?: boolean } = {}) {
  const server = new FakeSupabase()
  const made = makeCloud(server, options)
  disposables.push(made.cloud)
  return { server, ...made }
}

const sessionRow = (over: Record<string, unknown> = {}) => ({
  id: newId(),
  title: 'Q',
  status: 'active',
  created_at: '2026-12-01T10:00:00+00:00',
  updated_at: '2026-12-02T10:00:00+00:00',
  ...over
})

describe('Supabase configuration', () => {
  const key = (role: string) => `h.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.s`

  it('accepts an https project URL with an anon or publishable key', () => {
    const result = resolveSupabaseConfig({ url: 'https://abc.supabase.co/', anonKey: key('anon') })
    expect(result).toMatchObject({ ok: true, config: { url: 'https://abc.supabase.co' } })
    expect(
      resolveSupabaseConfig({ url: 'https://abc.supabase.co', anonKey: 'sb_publishable_abc' }).ok
    ).toBe(true)
  })

  it('allows plain http only for a local Supabase stack', () => {
    expect(resolveSupabaseConfig({ url: 'http://127.0.0.1:54321', anonKey: 'k' }).ok).toBe(true)
    expect(resolveSupabaseConfig({ url: 'http://example.com', anonKey: 'k' })).toMatchObject({
      ok: false,
      reason: 'invalid'
    })
  })

  it('refuses service_role and secret keys: they must never ship in a desktop app', () => {
    expect(
      resolveSupabaseConfig({ url: 'https://abc.supabase.co', anonKey: key('service_role') })
    ).toMatchObject({ ok: false, reason: 'invalid' })
    expect(
      resolveSupabaseConfig({ url: 'https://abc.supabase.co', anonKey: 'sb_secret_abc' })
    ).toMatchObject({ ok: false, reason: 'invalid' })
  })

  it('reports missing and malformed settings', () => {
    expect(resolveSupabaseConfig({})).toMatchObject({ ok: false, reason: 'missing' })
    expect(resolveSupabaseConfig({ url: 'https://abc.supabase.co' })).toMatchObject({
      ok: false,
      reason: 'missing'
    })
    expect(resolveSupabaseConfig({ url: 'not a url', anonKey: 'k' })).toMatchObject({
      ok: false,
      reason: 'invalid'
    })
  })

  it('an unconfigured service explains itself instead of crashing', async () => {
    const service = new SupabaseService(resolveSupabaseConfig({}), memoryStorage())
    expect(service.configured).toBe(false)
    expect(() => service.client()).toThrowError(/MAIN_VITE_SUPABASE_URL/)
    const auth = new AuthService(service, new Logger(null, false))
    await auth.init()
    expect(auth.getState()).toEqual({ configured: false, user: null })
    await expect(auth.signIn('a@b.co', 'password1')).rejects.toMatchObject({
      code: 'SUPABASE_NOT_CONFIGURED'
    })
  })
})

describe("requests carry the signed-in user's identity", () => {
  it('refuses to touch the network when nobody is signed in', async () => {
    const { server, cloud } = setup()
    await expect(new SessionRepository(cloud).listActive()).rejects.toMatchObject({
      code: 'AUTH_REQUIRED'
    })
    expect(server.requests).toHaveLength(0)
  })

  it("sends the anon key as apikey and the user's JWT as the bearer token", async () => {
    const { server, cloud } = setup({ signedIn: true })
    server.json('GET', /\/rest\/v1\/sessions$/, [])
    await new SessionRepository(cloud).listActive()
    const req = server.last()
    expect(req.headers.get('apikey')).toBe(ANON_KEY)
    expect(req.headers.get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
    expect(req.headers.get('x-client-info')).toMatch(/visionary-desktop/)
  })
})

describe('SessionRepository', () => {
  it('lists active conversations newest first and maps timestamps', async () => {
    const { server, cloud } = setup({ signedIn: true })
    const row = sessionRow({ title: 'Why is this slow?' })
    server.json('GET', /\/rest\/v1\/sessions$/, [row])
    const list = await new SessionRepository(cloud).listActive()
    const q = server.last().url.searchParams
    expect(q.get('status')).toBe('eq.active')
    expect(q.get('order')).toBe('updated_at.desc')
    expect(list[0]).toMatchObject({
      title: 'Why is this slow?',
      status: 'active',
      createdAt: Date.parse('2026-12-01T10:00:00Z')
    })
  })

  it('creates a conversation with a client-chosen id', async () => {
    const { server, cloud } = setup({ signedIn: true })
    const id = newId()
    server.json('POST', /\/rest\/v1\/sessions$/, sessionRow({ id, title: 'Hello' }), {
      status: 201
    })
    const created = await new SessionRepository(cloud).create({ id, title: 'Hello' })
    expect(JSON.parse(server.last().body)).toEqual({ id, title: 'Hello' }) // no user_id: the database fills it from the JWT
    expect(server.last().headers.get('prefer')).toContain('return=representation')
    expect(created.id).toBe(id)
  })

  it('returns null for a conversation that does not exist (or belongs to someone else)', async () => {
    const { server, cloud } = setup({ signedIn: true })
    server.json('GET', /\/rest\/v1\/sessions$/, [])
    expect(await new SessionRepository(cloud).get(newId())).toBeNull()
  })

  it('deletes one conversation, and all of them with a filter PostgREST accepts', async () => {
    const { server, cloud } = setup({ signedIn: true })
    server.on('DELETE', /\/rest\/v1\/sessions$/, () => new Response(null, { status: 204 }))
    const repo = new SessionRepository(cloud)
    const id = newId()
    await repo.delete(id)
    expect(server.last().url.searchParams.get('id')).toBe(`eq.${id}`)
    await repo.deleteAll()
    expect(server.last().url.searchParams.get('id')).toMatch(/^neq\./)
  })

  it('finds conversations older than a cutoff', async () => {
    const { server, cloud } = setup({ signedIn: true })
    server.json('GET', /\/rest\/v1\/sessions$/, [{ id: 'a' }, { id: 'b' }])
    const ids = await new SessionRepository(cloud).listIdsOlderThan(
      Date.parse('2026-11-01T00:00:00Z')
    )
    expect(ids).toEqual(['a', 'b'])
    expect(server.last().url.searchParams.get('updated_at')).toBe('lt.2026-11-01T00:00:00.000Z')
  })
})

describe('MessageRepository', () => {
  const messageRow = (over: Record<string, unknown> = {}) => ({
    id: newId(),
    session_id: newId(),
    role: 'assistant',
    content: 'Hi',
    provider: 'gemini',
    model: 'gem',
    response_group_id: newId(),
    input_tokens: 10,
    output_tokens: 4,
    created_at: '2026-12-02T10:00:00+00:00',
    ...over
  })

  it('inserts with snake_case columns and maps the stored row back', async () => {
    const { server, cloud } = setup({ signedIn: true })
    const row = messageRow()
    server.json('POST', /\/rest\/v1\/messages$/, row, { status: 201 })
    const saved = await new MessageRepository(cloud).insert({
      id: row.id,
      sessionId: row.session_id,
      role: 'assistant',
      content: 'Hi',
      provider: 'gemini',
      model: 'gem',
      responseGroupId: row.response_group_id,
      inputTokens: 10,
      outputTokens: 4
    })
    expect(JSON.parse(server.last().body)).toEqual({
      id: row.id,
      session_id: row.session_id,
      role: 'assistant',
      content: 'Hi',
      provider: 'gemini',
      model: 'gem',
      response_group_id: row.response_group_id,
      input_tokens: 10,
      output_tokens: 4
    })
    expect(saved).toMatchObject({
      sessionId: row.session_id,
      responseGroupId: row.response_group_id,
      inputTokens: 10
    })
  })

  it('lists in insertion order and pages through long conversations', async () => {
    const { server, cloud } = setup({ signedIn: true })
    let page = 0
    server.on('GET', /\/rest\/v1\/messages$/, () => {
      page += 1
      return Response.json(Array.from({ length: page === 1 ? 1000 : 5 }, () => messageRow()))
    })
    const all = await new MessageRepository(cloud).listBySession('sess')
    expect(all).toHaveLength(1005)
    expect(server.requests).toHaveLength(2)
    const q = server.requests[0]!.url.searchParams
    expect(q.get('session_id')).toBe('eq.sess')
    expect(q.get('order')).toBe('seq.asc')
    expect(server.requests[1]!.url.searchParams.get('offset')).toBe('1000')
  })

  it('counts messages with a HEAD request', async () => {
    const { server, cloud } = setup({ signedIn: true })
    server.on(
      'HEAD',
      /\/rest\/v1\/messages$/,
      () => new Response(null, { status: 200, headers: { 'content-range': '0-0/7' } })
    )
    expect(await new MessageRepository(cloud).countBySession('sess')).toBe(7)
  })
})

describe('AttachmentRepository', () => {
  it('stores metadata and the synced storage path, never a local file path', async () => {
    const { server, cloud } = setup({ signedIn: true })
    const id = newId()
    const sessionId = newId()
    const messageId = newId()
    const path = `${USER_ID}/${sessionId}/${id}.jpg`
    server.json(
      'POST',
      /\/rest\/v1\/attachments$/,
      {
        id,
        session_id: sessionId,
        message_id: messageId,
        mime_type: 'image/jpeg',
        width: 640,
        height: 480,
        storage_path: path,
        created_at: '2026-12-02T10:00:00+00:00'
      },
      { status: 201 }
    )
    const record = await new AttachmentRepository(cloud).insert({
      id,
      sessionId,
      messageId,
      mimeType: 'image/jpeg',
      width: 640,
      height: 480,
      storagePath: path
    })
    expect(Object.keys(JSON.parse(server.last().body)).sort()).toEqual([
      'height',
      'id',
      'message_id',
      'mime_type',
      'session_id',
      'storage_path',
      'width'
    ])
    expect(record.storagePath).toBe(path)
  })
})

describe('error handling', () => {
  it('maps an expired JWT to AUTH_REQUIRED', async () => {
    const { server, cloud } = setup({ signedIn: true })
    server.json(
      'GET',
      /\/rest\/v1\/sessions$/,
      { code: 'PGRST301', message: 'JWT expired' },
      { status: 401 }
    )
    await expect(new SessionRepository(cloud).listActive()).rejects.toMatchObject({
      code: 'AUTH_REQUIRED'
    })
  })

  it('reports a row-level-security refusal without blaming the session', async () => {
    const { server, cloud } = setup({ signedIn: true })
    server.json(
      'POST',
      /\/rest\/v1\/sessions$/,
      { code: '42501', message: 'new row violates row-level security policy' },
      { status: 403 }
    )
    const error = await new SessionRepository(cloud)
      .create({ id: newId(), title: 'x' })
      .catch((e) => e)
    expect(error.code).toBe('DATABASE')
    expect(error.message).toBe('You do not have access to that data.')
  })

  it('maps a lost connection to CLOUD_UNAVAILABLE and marks it retryable', async () => {
    const { server, cloud } = setup({ signedIn: true })
    server.networkDown = true
    const started = Date.now()
    const error = await new SessionRepository(cloud).listActive().catch((e) => e)
    expect(error).toMatchObject({ code: 'CLOUD_UNAVAILABLE', retryable: true })
    expect(Date.now() - started).toBeLessThan(1000) // no hidden multi-second retry loop
    expect(server.requests).toHaveLength(0)
  })

  it('never exposes raw database messages', async () => {
    const { server, cloud } = setup({ signedIn: true })
    server.json(
      'GET',
      /\/rest\/v1\/sessions$/,
      { code: 'XX000', message: 'relation "public.secret_table" blew up at 10.0.0.5' },
      { status: 500 }
    )
    const error = await new SessionRepository(cloud).listActive().catch((e) => e)
    expect(error.message).not.toMatch(/secret_table|10\.0\.0\.5|relation/)
  })
})

describe('SupabaseScreenshotStorage', () => {
  it('uploads into the screenshots bucket with the right content type', async () => {
    const { server, cloud } = setup({ signedIn: true })
    server.json('POST', /\/storage\/v1\/object\/screenshots\/.+/, { Key: 'screenshots/x' })
    const path = `${USER_ID}/${newId()}/${newId()}.jpg`
    await new SupabaseScreenshotStorage(cloud).upload(path, Buffer.from('jpegbytes'), 'image/jpeg')
    const req = server.last()
    expect(req.url.pathname).toBe(`/storage/v1/object/screenshots/${path}`)
    expect(req.headers.get('authorization')).toBe(`Bearer ${ACCESS_TOKEN}`)
    expect(req.headers.get('x-upsert')).toBe('false')
  })

  it('downloads an object as a Buffer', async () => {
    const { server, cloud } = setup({ signedIn: true })
    server.on(
      'GET',
      /\/storage\/v1\/object\/screenshots\/.+/,
      () => new Response(Buffer.from('hello-image'), { headers: { 'content-type': 'image/jpeg' } })
    )
    const data = await new SupabaseScreenshotStorage(cloud).download(`${USER_ID}/s/a.jpg`)
    expect(data.toString()).toBe('hello-image')
  })

  it('removes objects in batches of 100', async () => {
    const { server, cloud } = setup({ signedIn: true })
    server.json('DELETE', /\/storage\/v1\/object\/screenshots$/, [])
    const paths = Array.from({ length: 250 }, (_, i) => `${USER_ID}/s/${i}.jpg`)
    await new SupabaseScreenshotStorage(cloud).remove(paths)
    expect(server.requests).toHaveLength(3)
    expect(JSON.parse(server.requests[0]!.body).prefixes).toHaveLength(100)
    expect(JSON.parse(server.requests[2]!.body).prefixes).toHaveLength(50)
  })

  it('does nothing for an empty list and reports failures with a storage-specific code', async () => {
    const { server, cloud } = setup({ signedIn: true })
    const storage = new SupabaseScreenshotStorage(cloud)
    await storage.remove([])
    expect(server.requests).toHaveLength(0)
    server.json(
      'POST',
      /\/storage\/v1\/object\/screenshots\/.+/,
      { statusCode: '400', error: 'Bad', message: 'internal detail' },
      { status: 400 }
    )
    await expect(
      storage.upload(`${USER_ID}/s/a.jpg`, Buffer.from('x'), 'image/jpeg')
    ).rejects.toMatchObject({ code: 'STORAGE_FAILED' })
  })
})

describe('AuthService', () => {
  const logger = new Logger(null, false)

  it('signs in with email and password and keeps the session in the storage adapter', async () => {
    const { server, cloud, storage } = setup()
    server.json('POST', /\/auth\/v1\/token$/, sessionPayload())
    const auth = new AuthService(cloud, logger)
    await auth.init()
    const states: Array<string | undefined> = []
    auth.onChange((s) => states.push(s.user?.email))

    const state = await auth.signIn('huyy@example.com', 'correct-horse')
    expect(server.last().url.searchParams.get('grant_type')).toBe('password')
    expect(JSON.parse(server.last().body)).toMatchObject({
      email: 'huyy@example.com',
      password: 'correct-horse'
    })
    expect(state).toEqual({ configured: true, user: { id: USER_ID, email: 'huyy@example.com' } })
    expect(auth.requireUserId()).toBe(USER_ID)
    expect(states).toContain('huyy@example.com')
    expect(storage.data.has(SESSION_KEY)).toBe(true)
  })

  it('restores a saved session on start without calling the network', async () => {
    const { server, cloud } = setup({ signedIn: true })
    const auth = new AuthService(cloud, logger)
    await auth.init()
    expect(auth.getState().user?.email).toBe('huyy@example.com')
    expect(server.requests).toHaveLength(0)
  })

  it('explains wrong credentials without revealing which part was wrong', async () => {
    const { server, cloud } = setup()
    server.json(
      'POST',
      /\/auth\/v1\/token$/,
      { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' },
      { status: 400 }
    )
    const auth = new AuthService(cloud, logger)
    await expect(auth.signIn('a@b.co', 'wrong-password')).rejects.toMatchObject({
      code: 'AUTH_FAILED',
      message: 'The email or password is incorrect.'
    })
    expect(auth.getState().user).toBeNull()
  })

  it('tells the user to confirm their email', async () => {
    const { server, cloud } = setup()
    server.json(
      'POST',
      /\/auth\/v1\/token$/,
      { code: 400, error_code: 'email_not_confirmed', msg: 'Email not confirmed' },
      { status: 400 }
    )
    await expect(
      new AuthService(cloud, logger).signIn('a@b.co', 'password1')
    ).rejects.toMatchObject({ code: 'EMAIL_NOT_CONFIRMED' })
  })

  it('reports a lost connection while signing in', async () => {
    const { server, cloud } = setup()
    server.networkDown = true
    await expect(
      new AuthService(cloud, logger).signIn('a@b.co', 'password1')
    ).rejects.toMatchObject({ code: 'CLOUD_UNAVAILABLE' })
  })

  it('sign-up with email confirmation creates no session', async () => {
    const { server, cloud } = setup()
    server.json('POST', /\/auth\/v1\/signup$/, userObject('new@example.com'))
    const auth = new AuthService(cloud, logger)
    expect(await auth.signUp('new@example.com', 'long-enough-1')).toEqual({
      status: 'confirmation_required'
    })
    expect(auth.getState().user).toBeNull()
  })

  it('sign-up on a project without confirmation signs the user in', async () => {
    const { server, cloud } = setup()
    server.json('POST', /\/auth\/v1\/signup$/, sessionPayload('new@example.com'))
    const auth = new AuthService(cloud, logger)
    expect(await auth.signUp('new@example.com', 'long-enough-1')).toEqual({ status: 'signed_in' })
    expect(auth.getState().user?.email).toBe('new@example.com')
  })

  it('explains an existing account and weak passwords', async () => {
    const { server, cloud } = setup()
    const auth = new AuthService(cloud, logger)
    server.json(
      'POST',
      /\/auth\/v1\/signup$/,
      { code: 422, error_code: 'user_already_exists', msg: 'User already registered' },
      { status: 422 }
    )
    await expect(auth.signUp('a@b.co', 'long-enough-1')).rejects.toMatchObject({
      message: expect.stringMatching(/already exists/)
    })
    const second = setup()
    second.server.json(
      'POST',
      /\/auth\/v1\/signup$/,
      { code: 422, error_code: 'weak_password', msg: 'Password is known to be weak' },
      { status: 422 }
    )
    await expect(
      new AuthService(second.cloud, logger).signUp('a@b.co', 'password123')
    ).rejects.toMatchObject({ message: expect.stringMatching(/too weak/) })
  })

  it('signs out this device only and clears the stored session', async () => {
    const { server, cloud, storage } = setup({ signedIn: true })
    server.on('POST', /\/auth\/v1\/logout$/, () => new Response(null, { status: 204 }))
    const auth = new AuthService(cloud, logger)
    await auth.init()
    const state = await auth.signOut()
    expect(server.last().url.searchParams.get('scope')).toBe('local')
    expect(state.user).toBeNull()
    expect(storage.data.has(SESSION_KEY)).toBe(false)
    expect(() => auth.requireUserId()).toThrowError(/Sign in/)
  })

  it('signs out locally even when the network is down', async () => {
    const { server, cloud } = setup({ signedIn: true })
    const auth = new AuthService(cloud, logger)
    await auth.init()
    server.networkDown = true
    expect((await auth.signOut()).user).toBeNull()
  })
})
