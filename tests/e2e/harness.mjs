import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright-core'

const require = createRequire(import.meta.url)
export const root = resolve(import.meta.dirname, '../..')
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let failures = 0
export const failureCount = () => failures

export async function step(name, fn) {
  const started = Date.now()
  try {
    await fn()
    console.log(`  ok   ${name} (${Date.now() - started} ms)`)
  } catch (error) {
    failures++
    console.log(`  FAIL ${name}\n       ${String(error.message).split('\n').join('\n       ')}`)
  }
}

export async function until(predicate, label, timeout = 8000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await predicate()) return
    await sleep(50)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

export function shotsDir(name) {
  const dir = process.env.E2E_SHOTS ?? join(tmpdir(), name)
  mkdirSync(dir, { recursive: true })
  return dir
}

/** Starts the built app against a fake Supabase, optionally with extra environment. */
export async function launchApp({ userData, supabaseUrl, scale = 1, env = {} }) {
  const app = await electron.launch({
    executablePath: require('electron'),
    args: ['.', '--no-sandbox', '--disable-gpu', `--force-device-scale-factor=${scale}`],
    cwd: root,
    env: {
      ...process.env,
      VISIONARY_USER_DATA_DIR: userData,
      VISIONARY_SUPABASE_URL: supabaseUrl,
      VISIONARY_SUPABASE_ANON_KEY: 'sb_publishable_e2e_key',
      ...env
    }
  })
  const floating = await app.firstWindow()
  await floating.waitForLoadState('domcontentloaded')
  // Playwright emulates a light colour scheme by default; turn that off so the app's real theme shows.
  await floating.emulateMedia({ colorScheme: null })
  const windowByHash = (hash) => app.windows().find((w) => w.url().endsWith(`#/${hash}`))
  return { app, floating, windowByHash }
}
