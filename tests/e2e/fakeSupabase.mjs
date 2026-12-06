import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'

export const USER_ID = '11111111-1111-4111-8111-111111111111'
export const EMAIL = 'huyy@example.com'
export const PASSWORD = 'correct-horse-battery'

/**
 * A small stand-in for Supabase Auth and PostgREST, enough for the app's own queries:
 * eq/neq/lt filters, order, limit/offset, single-object responses, count, cascade deletes.
 */
export async function startFakeSupabase() {
  const tables = { sessions: [], messages: [], attachments: [] }
  const log = []
  let seq = 0

  const user = {
    id: USER_ID,
    aud: 'authenticated',
    role: 'authenticated',
    email: EMAIL,
    app_metadata: {},
    user_metadata: {},
    created_at: '2026-12-01T00:00:00Z'
  }
  const session = () => ({
    access_token: 'e2e.access.token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: 'e2e-refresh',
    user
  })

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers })
    res.end(body === undefined ? undefined : JSON.stringify(body))
  }

  const matches = (row, params) => {
    for (const [key, value] of params) {
      if (['select', 'order', 'limit', 'offset', 'columns'].includes(key)) continue
      const [op, ...rest] = value.split('.')
      const operand = rest.join('.')
      if (op === 'eq' && String(row[key]) !== operand) return false
      if (op === 'neq' && String(row[key]) === operand) return false
      if (op === 'lt' && !(String(row[key]) < operand)) return false
    }
    return true
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    log.push(`${req.method} ${url.pathname}${url.search}`)

    // ---------------------------------------------------------------- auth
    if (url.pathname === '/auth/v1/token') {
      const body = JSON.parse(raw || '{}')
      if (body.email === EMAIL && body.password === PASSWORD) return send(res, 200, session())
      return send(res, 400, {
        code: 400,
        error_code: 'invalid_credentials',
        msg: 'Invalid login credentials'
      })
    }
    if (url.pathname === '/auth/v1/logout') return send(res, 204)

    // ---------------------------------------------------------------- PostgREST
    const match = /^\/rest\/v1\/(sessions|messages|attachments)$/.exec(url.pathname)
    if (!match) return send(res, 404, { message: `no route ${url.pathname}` })
    if (!req.headers.authorization?.endsWith('e2e.access.token'))
      return send(res, 401, { code: 'PGRST301', message: 'JWT expired' })
    const name = match[1]
    const rows = tables[name]
    const wantsObject = (req.headers.accept ?? '').includes('vnd.pgrst.object')
    const respond = (list, status = 200) => {
      if (wantsObject)
        return list.length === 1
          ? send(res, status, list[0])
          : send(res, 406, { code: 'PGRST116', message: 'no rows' })
      return send(res, status, list)
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      let list = rows.filter((r) => matches(r, url.searchParams))
      const order = url.searchParams.get('order')
      if (order) {
        const [col, dir] = order.split('.')
        list = [...list].sort(
          (a, b) => (a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0) * (dir === 'desc' ? -1 : 1)
        )
      }
      const total = list.length
      const offset = Number(url.searchParams.get('offset') ?? 0)
      const limit = Number(url.searchParams.get('limit') ?? total)
      list = list.slice(offset, offset + limit)
      if (req.method === 'HEAD')
        return send(res, 200, undefined, { 'content-range': `0-0/${total}` })
      return respond(list)
    }

    if (req.method === 'POST') {
      const body = JSON.parse(raw)
      const inserted = (Array.isArray(body) ? body : [body]).map((input) => {
        const now = new Date().toISOString()
        const row = { id: randomUUID(), user_id: USER_ID, created_at: now, ...input }
        if (name === 'sessions') Object.assign(row, { status: 'active', updated_at: now, ...input })
        if (name === 'messages') {
          row.seq = ++seq
          const owner = tables.sessions.find((s) => s.id === row.session_id)
          if (!owner) return null
          owner.updated_at = new Date().toISOString()
        }
        if (name === 'attachments' && !tables.sessions.find((s) => s.id === row.session_id))
          return null
        rows.push(row)
        return row
      })
      if (inserted.includes(null))
        return send(res, 409, { code: '23503', message: 'foreign key violation' })
      return (req.headers.prefer ?? '').includes('return=representation')
        ? respond(inserted, 201)
        : send(res, 201)
    }

    if (req.method === 'DELETE') {
      const doomed = rows.filter((r) => matches(r, url.searchParams))
      tables[name] = rows.filter((r) => !doomed.includes(r))
      if (name === 'sessions') {
        const ids = new Set(doomed.map((s) => s.id))
        tables.messages = tables.messages.filter((m) => !ids.has(m.session_id))
        tables.attachments = tables.attachments.filter((a) => !ids.has(a.session_id))
      }
      return send(res, 204)
    }
    return send(res, 405, { message: 'method not allowed' })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}`,
    tables,
    log,
    close: () => new Promise((r) => server.close(r))
  }
}
