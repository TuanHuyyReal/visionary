import { shell, type BrowserWindow, type WebPreferences } from 'electron'
import type { WindowKind } from '@shared/types'
import type { AppPaths } from '../paths'

export function securePreferences(paths: AppPaths, isDev: boolean): WebPreferences {
  return {
    preload: paths.preload,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    spellcheck: false,
    devTools: isDev
  }
}

/** Loads the single renderer bundle with a hash route telling it which window it is. */
export async function loadRenderer(
  win: BrowserWindow,
  kind: WindowKind,
  paths: AppPaths
): Promise<void> {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) await win.loadURL(`${devUrl}#/${kind}`)
  else await win.loadFile(paths.rendererIndex, { hash: `/${kind}` })
}

/** Windows never navigate away from the app and never open new windows of their own. */
export function lockNavigation(win: BrowserWindow, paths: AppPaths): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Links in rendered answers open in the user's browser, and only if they are plain https.
    if (/^https:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (!paths.trustedRendererPrefixes.some((prefix) => url.startsWith(prefix)))
      event.preventDefault()
  })
  win.webContents.on('will-attach-webview', (event) => event.preventDefault())
}
