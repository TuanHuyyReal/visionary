import type { SupportedStorage } from '@supabase/supabase-js'
import { resolveSupabaseConfig } from '../../electron/main/cloud/config'
import { SupabaseService } from '../../electron/main/cloud/SupabaseService'
import { USER_ID } from './helpers'

export const SUPABASE_URL = 'https://testproj.supabase.co'
export const ANON_KEY = 'sb_publishable_test_anon_key_123456'
export const ACCESS_TOKEN = 'header.payload.signature'
export const SESSION_KEY = 'sb-testproj-auth-token'

export interface Recorded {
  method: string
  url: URL
  headers: Headers
  body: string
}

type Handler = (req: Recorded) => Response | Promise<Response>

/** A tiny stand-in for the Supabase HTTP API. Records every request and answers from routes. */
export class FakeSupabase {
  requests: Recorded[] = []
  private routes: Array<{ method: string; path: RegExp; handler: Handler }> = []
  networkDown = false

  on(method: string, path: RegExp, handler: Handler): this {
    this.routes.push({ method, path, handler })
    return this
  }

  json(method: string, path: RegExp, body: unknown, init: ResponseInit = {}): this {
    return this.on(method, path, () => Response.json(body, init))
  }

  fetch: typeof fetch = async (input, init) => {
    if (this.networkDown)
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })
    const request = new Request(input as string | URL | Request, init)
    const recorded: Recorded = {
      method: request.method,
      url: new URL(request.url),
      headers: request.headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? '' : await request.text()
    }
    this.requests.push(recorded)
    const route = this.routes.find(
      (r) => r.method === recorded.method && r.path.test(recorded.url.pathname)
    )
    if (!route)
      return Response.json(
        { message: `No fake route for ${recorded.method} ${recorded.url.pathname}` },
        { status: 599 }
      )
    return route.handler(recorded)
  }

  last(): Recorded {
    return this.requests[this.requests.length - 1] as Recorded
  }
}

export function memoryStorage(
  initial: Record<string, string> = {}
): SupportedStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => void data.set(k, v),
    removeItem: async (k) => void data.delete(k)
  }
}

export const userObject = (email = 'huyy@example.com') => ({
  id: USER_ID,
  aud: 'authenticated',
  role: 'authenticated',
  email,
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-12-01T00:00:00Z'
})

export const sessionPayload = (email = 'huyy@example.com') => ({
  access_token: ACCESS_TOKEN,
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  refresh_token: 'refresh-token',
  user: userObject(email)
})

export function makeCloud(server: FakeSupabase, options: { signedIn?: boolean } = {}) {
  const storage = memoryStorage(
    options.signedIn ? { [SESSION_KEY]: JSON.stringify(sessionPayload()) } : {}
  )
  const cloud = new SupabaseService(
    resolveSupabaseConfig({ url: SUPABASE_URL, anonKey: ANON_KEY }),
    storage,
    {
      fetch: server.fetch
    }
  )
  return { cloud, storage }
}
