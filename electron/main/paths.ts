import { app } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export interface AppPaths {
  userData: string
  settingsFile: string
  /** Encrypted provider API keys (OpenAI, Gemini). Never synced anywhere. */
  keysFile: string
  /** Encrypted Supabase session. */
  authFile: string
  logFile: string
  /** Screenshots kept on this device when history is enabled. */
  screenshotsDir: string
  /** Pending captures and, with history off, sent screenshots. Wiped on start and quit. */
  tempDir: string
  preload: string
  rendererIndex: string
  /** URL prefixes that renderer windows are allowed to load, for sender validation. */
  trustedRendererPrefixes: string[]
}

export function resolvePaths(): AppPaths {
  const userData = app.getPath('userData')
  const rendererIndex = join(__dirname, '../renderer/index.html')
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  return {
    userData,
    settingsFile: join(userData, 'settings.json'),
    keysFile: join(userData, 'provider-keys.json'),
    authFile: join(userData, 'auth-session.bin'),
    logFile: join(userData, 'logs', 'visionary.log'),
    screenshotsDir: join(userData, 'screenshots'),
    tempDir: join(app.getPath('temp'), 'visionary-screenshots'),
    preload: join(__dirname, '../preload/index.js'),
    rendererIndex,
    trustedRendererPrefixes: devUrl
      ? [devUrl]
      : [pathToFileURL(join(__dirname, '../renderer/')).href]
  }
}
