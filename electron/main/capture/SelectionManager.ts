import type { BrowserWindow } from 'electron'
import { AppException } from '@shared/errors'
import { CAPTURE_CONFIG } from '@shared/constants'
import type { OverlayFrame, SelectionRect } from '@shared/types'
import type { Logger } from '../logging/Logger'
import type { WindowManager } from '../windows/WindowManager'
import type { CaptureFrame } from './types'

interface ActiveSelection {
  frame: CaptureFrame
  window: BrowserWindow
  resolve: (selection: SelectionRect | null) => void
  timer: ReturnType<typeof setTimeout>
}

/**
 * Owns the lifetime of the selection overlay. `begin` resolves with the rectangle the user chose,
 * or null if they cancelled (Escape, Cancel button, overlay closed, or the safety timeout).
 */
export class SelectionManager {
  private active: ActiveSelection | null = null

  constructor(
    private readonly windows: Pick<WindowManager, 'createCaptureOverlay' | 'closeCaptureOverlay'>,
    private readonly logger: Logger
  ) {}

  isActive(): boolean {
    return this.active !== null
  }

  begin(frame: CaptureFrame): Promise<SelectionRect | null> {
    if (this.active) return Promise.resolve(null)
    return new Promise((resolve) => {
      const window = this.windows.createCaptureOverlay(frame.display)
      const timer = setTimeout(() => {
        this.logger.info('Capture overlay timed out')
        this.finish(null)
      }, CAPTURE_CONFIG.overlayTimeoutMs)
      this.active = { frame, window, resolve, timer }

      // Escape is also caught here, in the main process, so it works even if the page is busy.
      window.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.key === 'Escape') {
          event.preventDefault()
          this.finish(null)
        }
      })
      window.on('closed', () => this.finish(null))
    })
  }

  /** True when `webContentsId` belongs to the overlay currently being shown. */
  owns(webContentsId: number): boolean {
    return (
      !!this.active &&
      !this.active.window.isDestroyed() &&
      this.active.window.webContents.id === webContentsId
    )
  }

  getFrame(): OverlayFrame {
    if (!this.active)
      throw new AppException('CAPTURE_UNAVAILABLE', 'There is no capture in progress.')
    const { frame } = this.active
    return { dataUrl: frame.overlayDataUrl, imageWidth: frame.width, imageHeight: frame.height }
  }

  /** The overlay page has decoded the screenshot. Only now is the window shown. */
  markReady(): void {
    const window = this.active?.window
    if (!window || window.isDestroyed()) return
    window.show()
    window.focus()
  }

  submit(selection: SelectionRect): void {
    this.finish(selection)
  }

  cancel(): void {
    this.finish(null)
  }

  private finish(result: SelectionRect | null): void {
    const active = this.active
    if (!active) return
    this.active = null
    clearTimeout(active.timer)
    this.windows.closeCaptureOverlay()
    active.resolve(result)
  }
}
