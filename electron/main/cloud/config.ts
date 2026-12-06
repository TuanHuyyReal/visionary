export interface SupabaseConfig {
  url: string
  anonKey: string
}

export type ConfigResult =
  | { ok: true; config: SupabaseConfig }
  | { ok: false; reason: 'missing' | 'invalid'; message: string }

interface RawEnv {
  url?: string | undefined
  anonKey?: string | undefined
}

/** Decodes the role claim of a JWT-style key without verifying it. */
function jwtRole(key: string): string | null {
  const parts = key.split('.')
  if (parts.length !== 3) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[1] as string, 'base64url').toString('utf8')) as {
      role?: string
    }
    return payload.role ?? null
  } catch {
    return null
  }
}

/**
 * Validates the Supabase connection settings. A desktop app ships its configuration to every user,
 * so only the public anon key is acceptable. Elevated keys are refused outright.
 */
export function resolveSupabaseConfig(raw: RawEnv): ConfigResult {
  const url = raw.url?.trim() ?? ''
  const anonKey = raw.anonKey?.trim() ?? ''
  if (!url || !anonKey) {
    return {
      ok: false,
      reason: 'missing',
      message:
        'Supabase is not configured. Set MAIN_VITE_SUPABASE_URL and MAIN_VITE_SUPABASE_ANON_KEY in .env and rebuild.'
    }
  }

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, reason: 'invalid', message: 'The Supabase URL is not a valid URL.' }
  }
  const isLocal = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname)
  if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) {
    return { ok: false, reason: 'invalid', message: 'The Supabase URL must use https.' }
  }

  if (anonKey.startsWith('sb_secret_') || jwtRole(anonKey) === 'service_role') {
    return {
      ok: false,
      reason: 'invalid',
      message:
        'A Supabase secret / service_role key was provided. Use the anon (publishable) key; never ship the secret key in a desktop app.'
    }
  }

  return { ok: true, config: { url: parsed.origin, anonKey } }
}

/** Reads the build-time (`MAIN_VITE_*`) values, falling back to runtime environment variables. */
export function readSupabaseConfig(): ConfigResult {
  return resolveSupabaseConfig({
    url: import.meta.env.MAIN_VITE_SUPABASE_URL ?? process.env.VISIONARY_SUPABASE_URL,
    anonKey: import.meta.env.MAIN_VITE_SUPABASE_ANON_KEY ?? process.env.VISIONARY_SUPABASE_ANON_KEY
  })
}
