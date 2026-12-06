import { app, dialog, globalShortcut, Menu, session } from 'electron'
import { APP_ID } from '@shared/constants'
import { AppLifecycle } from './app/AppLifecycle'
import { TrayManager } from './app/TrayManager'
import { createServices, type Services } from './container'
import { createIpc } from './ipc'
import { registerHandlers } from './ipc/handlers'
import { resolvePaths } from './paths'
import { ValidationService } from './security/ValidationService'

const isDev = !app.isPackaged

// Lets tests and developers run against a throw-away profile.
const profileOverride = process.env['VISIONARY_USER_DATA_DIR']
if (profileOverride) app.setPath('userData', profileOverride)
app.setAppUserModelId(APP_ID)

const lifecycle = new AppLifecycle()
let services: Services | null = null
let tray: TrayManager | null = null

if (!lifecycle.acquireSingleInstance(() => services?.windows.showFloating())) {
  app.quit()
} else {
  app
    .whenReady()
    .then(start)
    .catch((error) => {
      dialog.showErrorBox(
        'Visionary could not start',
        error instanceof Error ? error.message : String(error)
      )
      app.quit()
    })
}

async function start(): Promise<void> {
  Menu.setApplicationMenu(null)
  hardenSession()

  const paths = resolvePaths()
  const s = createServices(paths, lifecycle, isDev)
  services = s
  // A stray error must not take the tray app down or pop an engineering dialog in front of the user.
  process.on('uncaughtException', (error) =>
    s.logger.error('Uncaught exception in the main process', error)
  )
  process.on('unhandledRejection', (reason) =>
    s.logger.error('Unhandled promise rejection in the main process', reason)
  )
  await s.init()

  const validation = new ValidationService(
    (id) => s.windows.kindOf(id),
    paths.trustedRendererPrefixes
  )
  registerHandlers(createIpc(validation, s.logger), s)

  tray = new TrayManager({
    openAssistant: () => s.windows.showFloating(),
    captureScreen: () => void s.capture.start(),
    openSettings: () => s.windows.openSettings(),
    quit: () => lifecycle.quit()
  })
  tray.create()

  lifecycle.onQuit(() => {
    globalShortcut.unregisterAll()
    tray?.destroy()
    void s.dispose()
  })

  const settings = s.settings.get()
  const status = s.shortcuts.registerAll({
    capture: settings.captureShortcut,
    toggle: settings.toggleShortcut
  })
  for (const [name, state] of Object.entries(status)) {
    if (!state.registered) {
      s.windows.notify({
        level: 'warning',
        message: `The ${name === 'capture' ? 'capture' : 'show/hide'} shortcut (${state.accelerator}) could not be registered. Choose another in Settings.`
      })
    }
  }

  // When started by Windows at login, stay in the tray instead of opening a window.
  const window = s.windows.ensureFloating()
  if (!app.getLoginItemSettings().wasOpenedAtLogin) {
    window.once('ready-to-show', () => s.windows.showFloating())
  }
}

/** The app never needs camera, microphone, notifications or similar: refuse them all. */
function hardenSession(): void {
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) =>
    callback(false)
  )
  session.defaultSession.setPermissionCheckHandler(() => false)
}
