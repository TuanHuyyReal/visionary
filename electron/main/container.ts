import { app, globalShortcut, nativeTheme } from 'electron'
import { IPC } from '@shared/ipc'
import { AIOrchestrator } from './ai/AIOrchestrator'
import { GeminiProvider } from './ai/GeminiProvider'
import { OpenAIProvider } from './ai/OpenAIProvider'
import { PromptBuilder } from './ai/PromptBuilder'
import type { AppLifecycle } from './app/AppLifecycle'
import { ShortcutService } from './app/ShortcutService'
import { AuthService } from './auth/AuthService'
import { AttachmentService } from './capture/AttachmentService'
import { CaptureService } from './capture/CaptureService'
import { ImageProcessor } from './capture/ImageProcessor'
import { ElectronScreenGrabber } from './capture/ScreenGrabber'
import { SelectionManager } from './capture/SelectionManager'
import { readSupabaseConfig } from './cloud/config'
import { EncryptedAuthStorage } from './cloud/EncryptedAuthStorage'
import { SupabaseScreenshotStorage } from './cloud/ScreenshotStorage'
import { SupabaseService } from './cloud/SupabaseService'
import { AttachmentRepository } from './database/repositories/AttachmentRepository'
import { MessageRepository } from './database/repositories/MessageRepository'
import { SessionRepository } from './database/repositories/SessionRepository'
import { Logger } from './logging/Logger'
import type { AppPaths } from './paths'
import { electronCipher } from './security/electronCipher'
import { SecureStorage } from './security/SecureStorage'
import { selectCipher } from './security/selectCipher'
import { SessionService } from './session/SessionService'
import { SettingsController } from './settings/SettingsController'
import { SettingsService } from './settings/SettingsService'
import { WindowManager } from './windows/WindowManager'

export interface Services {
  paths: AppPaths
  logger: Logger
  windows: WindowManager
  settings: SettingsService
  settingsController: SettingsController
  secrets: SecureStorage
  cloud: SupabaseService
  auth: AuthService
  attachments: AttachmentService
  sessions: SessionService
  orchestrator: AIOrchestrator
  selection: SelectionManager
  capture: CaptureService
  shortcuts: ShortcutService
  /** Restores the saved sign-in and applies persisted settings. Call once before showing windows. */
  init(): Promise<void>
  dispose(): Promise<void>
}

/** Builds every service and connects them. The only place that knows how the pieces fit together. */
export function createServices(paths: AppPaths, lifecycle: AppLifecycle, isDev: boolean): Services {
  const logger = new Logger(paths.logFile)
  const settings = new SettingsService(paths.settingsFile)
  const cipher = selectCipher(electronCipher, { isPackaged: app.isPackaged, env: process.env })
  const secrets = new SecureStorage(paths.keysFile, cipher)

  const configResult = readSupabaseConfig()
  if (!configResult.ok) logger.warn(configResult.message)
  const cloud = new SupabaseService(configResult, new EncryptedAuthStorage(paths.authFile, cipher))
  const auth = new AuthService(cloud, logger)

  const windows = new WindowManager({ paths, logger, isDev, isQuitting: lifecycle.isQuitting })
  const processor = new ImageProcessor()
  const sessionStore = new SessionRepository(cloud)
  const messageStore = new MessageRepository(cloud)
  const attachmentStore = new AttachmentRepository(cloud)

  const attachments = new AttachmentService({
    attachments: attachmentStore,
    remote: new SupabaseScreenshotStorage(cloud),
    processor,
    persistentDir: paths.screenshotsDir,
    tempDir: paths.tempDir,
    getUserId: () => auth.requireUserId(),
    saveHistory: () => settings.get().saveScreenshotHistory,
    syncToCloud: () => settings.get().syncScreenshotsToCloud,
    logger,
    notify: (message) => windows.notify({ level: 'warning', message })
  })

  // The session service and the orchestrator need each other: deleting a conversation stops its
  // streams, and sending a message needs to know about local drafts. The closure below only runs
  // after both exist.
  const sessions = new SessionService({
    sessions: sessionStore,
    messages: messageStore,
    attachments: attachmentStore,
    attachmentService: attachments,
    cancelSession: (sessionId) => orchestrator.cancel({ sessionId }, { discard: true }),
    screenshotsPath: paths.screenshotsDir
  })

  // One set of providers: the orchestrator streams through them and "Test connection" reuses them.
  const providers = {
    openai: new OpenAIProvider({ getApiKey: () => secrets.get('openai') }),
    gemini: new GeminiProvider({ getApiKey: () => secrets.get('gemini') })
  }

  const orchestrator = new AIOrchestrator({
    providers,
    sessions: sessionStore,
    messages: messageStore,
    attachments: attachmentStore,
    attachmentService: attachments,
    drafts: sessions,
    settings,
    hasKey: (provider) => secrets.has(provider),
    promptBuilder: new PromptBuilder(),
    logger
  })

  const selection = new SelectionManager(windows, logger)
  const capture = new CaptureService({
    windows,
    grabber: new ElectronScreenGrabber(logger),
    selection,
    processor,
    attachments,
    sessions,
    logger
  })

  const shortcuts = new ShortcutService(
    globalShortcut,
    { capture: () => void capture.start(), toggle: () => windows.toggleFloating() },
    logger
  )

  const purgeExpired = (days: number): void => {
    if (!auth.getState().user) return
    sessions
      .purgeExpired(days)
      .catch((error) => logger.warn('Could not apply the retention setting', error))
  }

  const settingsController = new SettingsController({
    settings,
    secrets,
    shortcuts,
    providers,
    effects: {
      setTheme: (theme) => {
        nativeTheme.themeSource = theme
      },
      setLaunchAtLogin: (enabled) => {
        if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: enabled })
      },
      retentionChanged: purgeExpired
    },
    publish: (state) => windows.broadcast(IPC.settings.changed, state)
  })

  auth.onChange((state) => {
    windows.broadcast(IPC.auth.changed, state)
    if (state.user) {
      purgeExpired(settings.get().retentionDays)
    } else {
      // Signed out (by the user, or because the session ended): nothing of the account stays on screen.
      orchestrator.cancelAll()
      sessions.resetLocalState()
    }
  })

  return {
    paths,
    logger,
    windows,
    settings,
    settingsController,
    secrets,
    cloud,
    auth,
    attachments,
    sessions,
    orchestrator,
    selection,
    capture,
    shortcuts,
    async init() {
      attachments.wipeTemp()
      await auth.init()
      settingsController.applyStartupEffects()
    },
    async dispose() {
      shortcuts.unregisterAll()
      attachments.wipeTemp()
      await cloud.dispose()
    }
  }
}
