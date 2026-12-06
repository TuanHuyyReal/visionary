import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * Runs the real migration against a real PostgreSQL and attacks it as different users.
 * Skipped unless VISIONARY_TEST_PG_URL points at a superuser connection, for example:
 *   VISIONARY_TEST_PG_URL=postgres://postgres:test@127.0.0.1:5432/postgres npm run test:rls
 * A throw-away database is created and dropped around the run. The Supabase-provided pieces
 * (auth.uid, storage.objects, roles) are replaced by small stubs in supabase-stub.sql.
 */
const adminUrl = process.env.VISIONARY_TEST_PG_URL
const dbName = `visionary_rls_${process.pid}_${Date.now()}`

const alice = randomUUID()
const bob = randomUUID()
let admin: pg.Client
let client: pg.Client

type Sql = (text: string, values?: unknown[]) => Promise<pg.QueryResult>

/** Runs `fn` as an end user (or anonymous) inside a transaction that is always rolled back. */
async function as<T>(
  user: string | null,
  fn: (sql: Sql) => Promise<T>,
  role: 'authenticated' | 'anon' = 'authenticated'
): Promise<T> {
  await client.query('begin')
  try {
    await client.query(`set local role ${role}`)
    if (user)
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: user, role })
      ])
    return await fn((text, values) => client.query(text, values))
  } finally {
    await client.query('rollback')
  }
}

const code = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise
    return undefined
  } catch (error) {
    return (error as { code?: string }).code
  }
}

const sessionId = { alice: randomUUID(), bob: randomUUID() }
const messageId = { alice: randomUUID(), bob: randomUUID() }

describe.skipIf(!adminUrl)('Supabase schema and Row Level Security (real PostgreSQL)', () => {
  beforeAll(async () => {
    admin = new pg.Client({ connectionString: adminUrl })
    await admin.connect()
    await admin.query(`create database ${dbName}`)
    const url = new URL(adminUrl as string)
    url.pathname = `/${dbName}`
    client = new pg.Client({ connectionString: url.toString() })
    await client.connect()
    await client.query(readFileSync(resolve('tests/sql/supabase-stub.sql'), 'utf8'))
    await client.query(
      readFileSync(resolve('supabase/migrations/20261203000000_init_visionary.sql'), 'utf8')
    )
    await client.query('insert into auth.users (id, email) values ($1, $2), ($3, $4)', [
      alice,
      'alice@example.com',
      bob,
      'bob@example.com'
    ])

    // Seed one conversation per user, as each user, through the same policies the app uses.
    for (const [name, user] of [
      ['alice', alice],
      ['bob', bob]
    ] as const) {
      await client.query('begin')
      await client.query('set local role authenticated')
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: user })
      ])
      await client.query('insert into public.sessions (id, title) values ($1, $2)', [
        sessionId[name],
        `${name}'s chat`
      ])
      await client.query(
        "insert into public.messages (id, session_id, role, content) values ($1, $2, 'user', 'secret question')",
        [messageId[name], sessionId[name]]
      )
      await client.query(
        "insert into public.attachments (id, session_id, message_id, mime_type, width, height) values ($1, $2, $3, 'image/jpeg', 10, 10)",
        [randomUUID(), sessionId[name], messageId[name]]
      )
      await client.query('commit')
    }
  })

  afterAll(async () => {
    await client?.end()
    await admin?.query(`drop database if exists ${dbName} with (force)`)
    await admin?.end()
  })

  describe('isolation between users', () => {
    it.each(['sessions', 'messages', 'attachments'])(
      'a user only sees their own rows in %s',
      async (table) => {
        const aliceRows = await as(alice, (q) => q(`select user_id from public.${table}`))
        expect(aliceRows.rows).toHaveLength(1)
        expect(aliceRows.rows[0].user_id).toBe(alice)
        const bobRows = await as(bob, (q) => q(`select user_id from public.${table}`))
        expect(bobRows.rows.map((r) => r.user_id)).toEqual([bob])
      }
    )

    it("looking up another user's conversation by its exact id returns nothing", async () => {
      const rows = await as(bob, (q) =>
        q('select * from public.sessions where id = $1', [sessionId.alice])
      )
      expect(rows.rows).toHaveLength(0)
      const msgs = await as(bob, (q) =>
        q('select * from public.messages where session_id = $1', [sessionId.alice])
      )
      expect(msgs.rows).toHaveLength(0)
    })

    it("a user cannot update or delete another user's rows (zero rows affected)", async () => {
      const update = await as(bob, (q) =>
        q("update public.sessions set title = 'pwned' where id = $1", [sessionId.alice])
      )
      expect(update.rowCount).toBe(0)
      const del = await as(bob, (q) =>
        q('delete from public.sessions where id = $1', [sessionId.alice])
      )
      expect(del.rowCount).toBe(0)
      const delMsg = await as(bob, (q) =>
        q('delete from public.messages where id = $1', [messageId.alice])
      )
      expect(delMsg.rowCount).toBe(0)
      const still = await as(alice, (q) => q('select title from public.sessions'))
      expect(still.rows[0].title).toBe("alice's chat")
    })

    it('a user cannot create rows that claim to belong to someone else', async () => {
      const spoof = await code(
        as(bob, (q) => q("insert into public.sessions (title, user_id) values ('x', $1)", [alice]))
      )
      expect(spoof).toBe('42501') // row-level security violation
      const spoofMsg = await code(
        as(bob, (q) =>
          q(
            "insert into public.messages (session_id, user_id, role, content) values ($1, $2, 'user', 'x')",
            [sessionId.alice, alice]
          )
        )
      )
      expect(spoofMsg).toBe('42501')
    })

    it("a user cannot write into another user's conversation even with their own user_id", async () => {
      const result = await code(
        as(bob, (q) =>
          q(
            "insert into public.messages (session_id, role, content) values ($1, 'user', 'injected')",
            [sessionId.alice]
          )
        )
      )
      expect(result).toBe('23503') // composite foreign key (session_id, user_id) has no match
      const att = await code(
        as(bob, (q) =>
          q(
            "insert into public.attachments (session_id, mime_type, width, height) values ($1, 'image/jpeg', 1, 1)",
            [sessionId.alice]
          )
        )
      )
      expect(att).toBe('23503')
    })

    it("a user cannot attach their screenshot to another user's message", async () => {
      const result = await code(
        as(bob, (q) =>
          q(
            "insert into public.attachments (session_id, message_id, mime_type, width, height) values ($1, $2, 'image/jpeg', 1, 1)",
            [sessionId.bob, messageId.alice]
          )
        )
      )
      expect(result).toBe('42501')
    })

    it('a user cannot move a row to another owner with an update', async () => {
      const result = await code(
        as(alice, (q) => q('update public.sessions set user_id = $1', [bob]))
      )
      expect(result).toBe('42501')
    })
  })

  describe('signed-out and anonymous access', () => {
    it.each(['sessions', 'messages', 'attachments'])(
      'the anon role has no access to %s',
      async (table) => {
        expect(await code(as(null, (q) => q(`select * from public.${table}`), 'anon'))).toBe(
          '42501'
        )
        expect(await code(as(null, (q) => q(`delete from public.${table}`), 'anon'))).toBe('42501')
      }
    )

    it('an authenticated role without a user identity sees and writes nothing', async () => {
      const rows = await client.query('begin').then(async () => {
        try {
          await client.query('set local role authenticated')
          return await client.query('select * from public.sessions')
        } finally {
          await client.query('rollback')
        }
      })
      expect(rows.rows).toHaveLength(0)
      const insert = await code(
        as(null, (q) => q("insert into public.sessions (title) values ('x')"))
      )
      expect(insert).toBeDefined()
    })
  })

  describe('owner operations and integrity', () => {
    it('fills user_id from the JWT, so the app never has to send it', async () => {
      const row = await as(
        alice,
        async (q) =>
          (await q("insert into public.sessions (title) values ('mine') returning user_id")).rows[0]
      )
      expect(row.user_id).toBe(alice)
    })

    it('lets the owner read, update and delete their own data', async () => {
      await as(alice, async (q) => {
        const id = randomUUID()
        await q("insert into public.sessions (id, title) values ($1, 'temp')", [id])
        expect(
          (await q("update public.sessions set title = 'renamed' where id = $1", [id])).rowCount
        ).toBe(1)
        expect(
          (await q('select title from public.sessions where id = $1', [id])).rows[0].title
        ).toBe('renamed')
        expect((await q('delete from public.sessions where id = $1', [id])).rowCount).toBe(1)
      })
    })

    it("bumps the conversation's updated_at when a message is added", async () => {
      await as(alice, async (q) => {
        const id = randomUUID()
        await q(
          "insert into public.sessions (id, title, updated_at) values ($1, 't', now() - interval '2 days')",
          [id]
        )
        const before = (await q('select updated_at from public.sessions where id = $1', [id]))
          .rows[0].updated_at as Date
        await q(
          "insert into public.messages (session_id, role, content) values ($1, 'user', 'hi')",
          [id]
        )
        const after = (await q('select updated_at from public.sessions where id = $1', [id]))
          .rows[0].updated_at as Date
        expect(after.getTime()).toBeGreaterThan(before.getTime() + 24 * 3600 * 1000)
      })
    })

    it('keeps messages in insertion order with a monotonic seq', async () => {
      await as(alice, async (q) => {
        const id = randomUUID()
        await q("insert into public.sessions (id, title) values ($1, 't')", [id])
        for (const text of ['one', 'two', 'three']) {
          await q(
            "insert into public.messages (session_id, role, content) values ($1, 'user', $2)",
            [id, text]
          )
        }
        const rows = await q(
          'select content from public.messages where session_id = $1 order by seq',
          [id]
        )
        expect(rows.rows.map((r) => r.content)).toEqual(['one', 'two', 'three'])
      })
    })

    it('stores both Compare answers under one response group', async () => {
      await as(alice, async (q) => {
        const id = randomUUID()
        const group = randomUUID()
        await q("insert into public.sessions (id, title) values ($1, 't')", [id])
        await q(
          "insert into public.messages (session_id, role, content, provider, model, response_group_id) values ($1, 'assistant', 'a', 'openai', 'm1', $2), ($1, 'assistant', 'b', 'gemini', 'm2', $2)",
          [id, group]
        )
        const rows = await q(
          'select provider from public.messages where response_group_id = $1 order by seq',
          [group]
        )
        expect(rows.rows.map((r) => r.provider)).toEqual(['openai', 'gemini'])
      })
    })

    it('rejects invalid roles, providers, token counts, mime types and sizes', async () => {
      const id = sessionId.alice
      expect(
        await code(
          as(alice, (q) =>
            q(
              "insert into public.messages (session_id, role, content) values ($1, 'system', 'x')",
              [id]
            )
          )
        )
      ).toBe('23514')
      expect(
        await code(
          as(alice, (q) =>
            q(
              "insert into public.messages (session_id, role, content, provider) values ($1, 'assistant', 'x', 'claude')",
              [id]
            )
          )
        )
      ).toBe('23514')
      expect(
        await code(
          as(alice, (q) =>
            q(
              "insert into public.messages (session_id, role, content, input_tokens) values ($1, 'user', 'x', -1)",
              [id]
            )
          )
        )
      ).toBe('23514')
      expect(
        await code(
          as(alice, (q) =>
            q(
              "insert into public.attachments (session_id, mime_type, width, height) values ($1, 'application/pdf', 1, 1)",
              [id]
            )
          )
        )
      ).toBe('23514')
      expect(
        await code(
          as(alice, (q) =>
            q(
              "insert into public.attachments (session_id, mime_type, width, height) values ($1, 'image/png', 0, 1)",
              [id]
            )
          )
        )
      ).toBe('23514')
      expect(
        await code(as(alice, (q) => q("insert into public.sessions (title) values ('')")))
      ).toBe('23514')
    })

    it("only allows a storage path inside the owner's own folder", async () => {
      const own = `${alice}/${sessionId.alice}/${randomUUID()}.jpg`
      await as(alice, (q) =>
        q(
          "insert into public.attachments (session_id, mime_type, width, height, storage_path) values ($1, 'image/jpeg', 1, 1, $2)",
          [sessionId.alice, own]
        )
      )
      const foreign = `${bob}/${sessionId.bob}/${randomUUID()}.jpg`
      expect(
        await code(
          as(alice, (q) =>
            q(
              "insert into public.attachments (session_id, mime_type, width, height, storage_path) values ($1, 'image/jpeg', 1, 1, $2)",
              [sessionId.alice, foreign]
            )
          )
        )
      ).toBe('23514')
    })

    it('deleting a conversation removes its messages and screenshot records', async () => {
      await as(alice, async (q) => {
        await q('delete from public.sessions where id = $1', [sessionId.alice])
        expect((await q('select 1 from public.messages')).rowCount).toBe(0)
        expect((await q('select 1 from public.attachments')).rowCount).toBe(0)
      })
    })

    it('deleting a message detaches its screenshots instead of deleting them', async () => {
      await as(alice, async (q) => {
        await q('delete from public.messages where id = $1', [messageId.alice])
        const rows = await q('select message_id from public.attachments')
        expect(rows.rows).toEqual([{ message_id: null }])
      })
    })

    it("deleting an account removes all of that user's data", async () => {
      await client.query('begin')
      try {
        await client.query('delete from auth.users where id = $1', [alice])
        for (const table of ['sessions', 'messages', 'attachments']) {
          const rows = await client.query(`select 1 from public.${table} where user_id = $1`, [
            alice
          ])
          expect(rows.rowCount).toBe(0)
        }
        const bobs = await client.query('select 1 from public.sessions where user_id = $1', [bob])
        expect(bobs.rowCount).toBe(1)
      } finally {
        await client.query('rollback')
      }
    })
  })

  describe('screenshots storage bucket', () => {
    const object = (owner: string, bucket = 'screenshots') => ({
      bucket,
      name: `${owner}/${randomUUID()}/${randomUUID()}.jpg`
    })

    it('is private, size-limited and restricted to images', async () => {
      const row = (
        await client.query(
          "select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'screenshots'"
        )
      ).rows[0]
      expect(row.public).toBe(false)
      expect(Number(row.file_size_limit)).toBe(10 * 1024 * 1024)
      expect(row.allowed_mime_types).toEqual(['image/jpeg', 'image/png'])
    })

    it('lets a user store and read objects only inside their own folder', async () => {
      const mine = object(alice)
      await as(alice, async (q) => {
        await q('insert into storage.objects (bucket_id, name) values ($1, $2)', [
          mine.bucket,
          mine.name
        ])
        expect(
          (await q('select 1 from storage.objects where name = $1', [mine.name])).rowCount
        ).toBe(1)
      })
      const theirs = object(bob)
      expect(
        await code(
          as(alice, (q) =>
            q('insert into storage.objects (bucket_id, name) values ($1, $2)', [
              theirs.bucket,
              theirs.name
            ])
          )
        )
      ).toBe('42501')
    })

    it("hides other users' objects and refuses to modify or delete them", async () => {
      const secret = object(bob)
      await client.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [
        secret.bucket,
        secret.name
      ])
      try {
        await as(alice, async (q) => {
          expect(
            (await q('select 1 from storage.objects where name = $1', [secret.name])).rowCount
          ).toBe(0)
          expect(
            (
              await q('update storage.objects set name = $1 where name = $2', [
                `${alice}/stolen.jpg`,
                secret.name
              ])
            ).rowCount
          ).toBe(0)
          expect(
            (await q('delete from storage.objects where name = $1', [secret.name])).rowCount
          ).toBe(0)
        })
        await as(bob, async (q) => {
          expect(
            (await q('select 1 from storage.objects where name = $1', [secret.name])).rowCount
          ).toBe(1)
          expect(
            (await q('delete from storage.objects where name = $1', [secret.name])).rowCount
          ).toBe(1)
        })
      } finally {
        await client.query('delete from storage.objects where name = $1', [secret.name])
      }
    })

    it("does not let a user move their own object into someone else's folder", async () => {
      const mine = object(alice)
      await client.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [
        mine.bucket,
        mine.name
      ])
      try {
        expect(
          await code(
            as(alice, (q) =>
              q('update storage.objects set name = $1 where name = $2', [`${bob}/x.jpg`, mine.name])
            )
          )
        ).toBe('42501')
      } finally {
        await client.query('delete from storage.objects where name = $1', [mine.name])
      }
    })

    it('gives anonymous visitors nothing, and ignores other buckets', async () => {
      expect(await code(as(null, (q) => q('select 1 from storage.objects'), 'anon'))).toBe('42501')
      const other = object(alice, 'avatars')
      await client.query(
        "insert into storage.buckets (id, name) values ('avatars', 'avatars') on conflict do nothing"
      )
      expect(
        await code(
          as(alice, (q) =>
            q('insert into storage.objects (bucket_id, name) values ($1, $2)', [
              other.bucket,
              other.name
            ])
          )
        )
      ).toBe('42501')
    })
  })
})
