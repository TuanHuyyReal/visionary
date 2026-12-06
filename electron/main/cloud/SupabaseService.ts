import { createClient, type SupabaseClient, type SupportedStorage } from '@supabase/supabase-js'
import { AppException } from '@shared/errors'
import type { ConfigResult, SupabaseConfig } from './config'

export type ClientFactory = typeof createClient

/**
 * Owns the single Supabase client. It lives in the main process only: the renderer never sees the
 * URL, the key or any token. Every request carries the signed-in user's JWT, so Row Level Security
 * decides what can be read or written.
 */
export class SupabaseService {
  private readonly supabase: SupabaseClient | null
  readonly configError: string | null

  constructor(
    config: ConfigResult,
    authStorage: SupportedStorage,
    options: { factory?: ClientFactory; fetch?: typeof fetch } = {}
  ) {
    if (!config.ok) {
      this.supabase = null
      this.configError = config.message
      return
    }
    this.configError = null
    this.supabase = this.build(config.config, authStorage, options)
  }

  get configured(): boolean {
    return this.supabase !== null
  }

  /** The client, or an error the interface can explain when the build has no Supabase settings. */
  client(): SupabaseClient {
    if (!this.supabase) {
      throw new AppException(
        'SUPABASE_NOT_CONFIGURED',
        this.configError ?? 'Supabase is not configured for this build.'
      )
    }
    return this.supabase
  }

  /** Stops the background token-refresh timer. Call when the app quits. */
  async dispose(): Promise<void> {
    await this.supabase?.auth.stopAutoRefresh()
  }

  /** The signed-in user's ID, or an AUTH_REQUIRED error. Reads the locally held session. */
  async requireUserId(): Promise<string> {
    const { data, error } = await this.client().auth.getSession()
    const id = data.session?.user.id
    if (error || !id) throw new AppException('AUTH_REQUIRED', 'Sign in to continue.')
    return id
  }

  private build(
    config: SupabaseConfig,
    storage: SupportedStorage,
    options: { factory?: ClientFactory; fetch?: typeof fetch }
  ): SupabaseClient {
    const factory = options.factory ?? createClient
    return factory(config.url, config.anonKey, {
      auth: {
        storage,
        persistSession: true,
        autoRefreshToken: true,
        // There is no URL to parse in a desktop app; sessions come from signInWithPassword.
        detectSessionInUrl: false,
        flowType: 'pkce'
      },
      // Fail fast when offline instead of silently retrying for several seconds; the interface
      // shows a retryable error and the user decides.
      db: { retry: false },
      global: {
        headers: { 'X-Client-Info': 'visionary-desktop' },
        ...(options.fetch ? { fetch: options.fetch } : {})
      }
    })
  }
}
