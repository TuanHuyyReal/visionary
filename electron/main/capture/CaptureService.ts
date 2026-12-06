import { IPC } from '@shared/ipc'
import { AppException } from '@shared/errors'
import { CAPTURE_CONFIG, IMAGE_CONFIG } from '@shared/constants'
import { mapSelectionToImage } from '@shared/coordinates'
import type { SelectionRect } from '@shared/types'
import type { Logger } from '../logging/Logger'
import type { SessionService } from '../session/SessionService'
import type { WindowManager } from '../windows/WindowManager'
import type { AttachmentService } from './AttachmentService'
import type { ImageProcessor } from './ImageProcessor'
import type { ScreenGrabber } from './types'

export interface CaptureDeps {
  windows: Pick<
    WindowManager,
    'isFloatingVisible' | 'hideFloating' | 'showFloating' | 'notify' | 'send'
  >
  grabber: ScreenGrabber
  selection: {
    begin(frame: Awaited<ReturnType<ScreenGrabber['grabPrimary']>>): Promise<SelectionRect | null>
  }
  processor: Pick<ImageProcessor, 'cropAndOptimize'>
  attachments: Pick<AttachmentService, 'createFromCapture'>
  sessions: Pick<SessionService, 'createDraft' | 'exists'>
  logger: Logger
  /** Replaceable in tests. */
  delay?: (ms: number) => Promise<void>
  hideDelayMs?: number
}

const defaultDelay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * The capture workflow: hide the assistant, grab the screen, show the overlay, crop the chosen
 * region, store it as a pending attachment and bring the assistant back with the result.
 */
export class CaptureService {
  private busy = false

  constructor(private readonly deps: CaptureDeps) {}

  /**
   * Runs one capture. With `sessionId` the screenshot is attached to that conversation; without
   * it a new local draft conversation is created. Failures are reported to the user, not thrown.
   */
  async start(options: { sessionId?: string | undefined } = {}): Promise<void> {
    if (this.busy) return
    this.busy = true
    const { windows, logger } = this.deps
    const wasVisible = windows.isFloatingVisible()
    try {
      let sessionId = options.sessionId
      if (sessionId && !(await this.deps.sessions.exists(sessionId))) {
        throw new AppException('SESSION_NOT_FOUND', 'That conversation no longer exists.')
      }
      sessionId ??= this.deps.sessions.createDraft().id

      // The assistant must not appear in the screenshot: hide it and let the compositor catch up.
      if (wasVisible) windows.hideFloating()
      await (this.deps.delay ?? defaultDelay)(this.deps.hideDelayMs ?? CAPTURE_CONFIG.hideDelayMs)

      const frame = await this.deps.grabber.grabPrimary()
      const selection = await this.deps.selection.begin(frame)
      if (!selection) {
        if (wasVisible) windows.showFloating()
        return
      }

      // Overlay (CSS) pixels -> bitmap pixels, using the bitmap that was actually returned.
      const rect = mapSelectionToImage(
        selection,
        { width: frame.width, height: frame.height },
        IMAGE_CONFIG.minSelectionPixels
      )
      const processed = await this.deps.processor.cropAndOptimize(frame.png, rect)
      const preview = await this.deps.attachments.createFromCapture(sessionId, processed)

      windows.showFloating()
      windows.send('floating', IPC.capture.attachment, preview)
    } catch (thrown) {
      const message =
        thrown instanceof AppException
          ? thrown.message
          : 'The screenshot could not be captured. Try again.'
      if (!(thrown instanceof AppException)) logger.error('Capture failed', thrown)
      windows.showFloating()
      windows.notify({ level: 'error', message })
    } finally {
      this.busy = false
    }
  }
}
