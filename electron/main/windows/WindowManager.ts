import { type BrowserWindow, type Display } from 'electron'
import { IPC } from '@shared/ipc'
import type { AppNotice, WindowKind } from '@shared/types'
import type { Logger } from '../logging/Logger'
import type { AppPaths } from '../paths'
import { createCaptureWindow } from './CaptureWindow'
import { createFloatingWindow } from './FloatingWindow'
import { createSettingsWindow } from './SettingsWindow'

export interface WindowManagerDeps {
  paths: AppPaths
  logger: Logger
  isDev: boolean
  isQuitting: () => boolean
}

/** Creates the three window kinds, remembers which webContents is which, and routes messages. */
export class WindowManager {
  private floating: BrowserWindow | null = null
  private capture: BrowserWindow | null = null
  private settings: BrowserWindow | null = null
  private floatingLoaded = false
  private readonly queuedNotices: AppNotice[] = []
  private readonly kinds = new Map<number, WindowKind>()

  constructor(private readonly deps: WindowManagerDeps) {}

  kindOf(webContentsId: number): WindowKind | null {
    return this.kinds.get(webContentsId) ?? null
  }

  // ------------------------------------------------------------------ floating assistant

  ensureFloating(): BrowserWindow {
    if (this.floating && !this.floating.isDestroyed()) return this.floating
    const win = createFloatingWindow(this.deps.paths, this.deps.isDev)
    const id = win.webContents.id
    this.floating = win
    this.floatingLoaded = false
    this.kinds.set(id, 'floating')

    win.webContents.on('did-finish-load', () => {
      this.floatingLoaded = true
      for (const notice of this.queuedNotices.splice(0)) this.send('floating', IPC.notice, notice)
    })
    // Closing hides the assistant; the app keeps running in the tray.
    win.on('close', (event) => {
      if (!this.deps.isQuitting()) {
        event.preventDefault()
        win.hide()
      }
    })
    win.on('closed', () => {
      this.kinds.delete(id)
      this.floating = null
    })
    return win
  }

  showFloating(): void {
    const win = this.ensureFloating()
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    this.send('floating', IPC.window.shown, undefined)
  }

  hideFloating(): void {
    if (this.floating && !this.floating.isDestroyed()) this.floating.hide()
  }

  toggleFloating(): void {
    if (this.isFloatingVisible()) this.hideFloating()
    else this.showFloating()
  }

  isFloatingVisible(): boolean {
    return (
      !!this.floating &&
      !this.floating.isDestroyed() &&
      this.floating.isVisible() &&
      !this.floating.isMinimized()
    )
  }

  minimizeFloating(): void {
    this.floating?.minimize()
  }

  // ------------------------------------------------------------------ settings

  openSettings(): void {
    if (this.settings && !this.settings.isDestroyed()) {
      if (this.settings.isMinimized()) this.settings.restore()
      this.settings.show()
      this.settings.focus()
      return
    }
    const win = createSettingsWindow(this.deps.paths, this.deps.isDev)
    const id = win.webContents.id
    this.settings = win
    this.kinds.set(id, 'settings')
    win.on('closed', () => {
      this.kinds.delete(id)
      this.settings = null
    })
  }

  // ------------------------------------------------------------------ capture overlay

  createCaptureOverlay(display: Display): BrowserWindow {
    this.closeCaptureOverlay()
    const win = createCaptureWindow(display, this.deps.paths, this.deps.isDev)
    const id = win.webContents.id
    this.capture = win
    this.kinds.set(id, 'capture')
    win.on('closed', () => {
      this.kinds.delete(id)
      if (this.capture === win) this.capture = null
    })
    return win
  }

  closeCaptureOverlay(): void {
    const win = this.capture
    this.capture = null
    if (!win || win.isDestroyed()) return
    win.hide()
    // Escape arrives through the overlay's own before-input-event and Cancel through its own IPC
    // call. Destroying a window from inside one of its own handlers crashes Electron, so wait
    // until the handler has returned.
    setImmediate(() => {
      if (!win.isDestroyed()) win.destroy()
    })
  }

  // ------------------------------------------------------------------ messaging

  send(kind: WindowKind, channel: string, payload: unknown): void {
    const win = { floating: this.floating, capture: this.capture, settings: this.settings }[kind]
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed())
      win.webContents.send(channel, payload)
  }

  broadcast(channel: string, payload: unknown): void {
    for (const kind of ['floating', 'settings'] as const) this.send(kind, channel, payload)
  }

  /** Shows a message in the assistant, holding it until the window has loaded if necessary. */
  notify(notice: AppNotice): void {
    if (this.floatingLoaded) this.send('floating', IPC.notice, notice)
    else this.queuedNotices.push(notice)
  }

  destroyAll(): void {
    for (const win of [this.floating, this.capture, this.settings]) {
      if (win && !win.isDestroyed()) win.destroy()
    }
  }
}
