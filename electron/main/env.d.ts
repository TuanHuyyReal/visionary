/// <reference types="electron-vite/node" />

interface ImportMetaEnv {
  /** Supabase project URL. Injected at build/dev time from `.env` (MAIN_VITE_ prefix is main-only). */
  readonly MAIN_VITE_SUPABASE_URL?: string
  /** Supabase anon (publishable) key. Never put the service_role / secret key here. */
  readonly MAIN_VITE_SUPABASE_ANON_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
