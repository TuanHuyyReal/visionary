import { desktopCapturer, screen } from 'electron'
import { AppException } from '@shared/errors'
import type { Logger } from '../logging/Logger'
import type { CaptureFrame, ScreenGrabber } from './types'

/** Captures the primary display with Electron's desktopCapturer. */
export class ElectronScreenGrabber implements ScreenGrabber {
  constructor(private readonly logger: Logger) {}

  async grabPrimary(): Promise<CaptureFrame> {
    const display = screen.getPrimaryDisplay()
    // Ask for physical pixels. Windows scaling (125%, 150%...) makes logical size smaller.
    const thumbnailSize = {
      width: Math.max(1, Math.round(display.size.width * display.scaleFactor)),
      height: Math.max(1, Math.round(display.size.height * display.scaleFactor))
    }

    let sources: Electron.DesktopCapturerSource[]
    try {
      sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize })
    } catch (error) {
      this.logger.error('desktopCapturer failed', error)
      throw new AppException(
        'CAPTURE_UNAVAILABLE',
        'The screen could not be captured. Check that Windows allows screen capture.'
      )
    }

    const matched = sources.find((s) => s.display_id === String(display.id))
    if (!matched && sources.length > 1)
      this.logger.warn('No capture source matched the primary display; using the first source')
    const source = matched ?? sources[0]
    if (!source || source.thumbnail.isEmpty()) {
      throw new AppException('CAPTURE_EMPTY', 'The screen capture was empty. Try again.')
    }

    // The returned bitmap may differ from the requested size; always trust what came back.
    const { width, height } = source.thumbnail.getSize()
    const jpeg = source.thumbnail.toJPEG(90)
    return {
      png: source.thumbnail.toPNG(),
      overlayDataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
      width,
      height,
      display
    }
  }
}
