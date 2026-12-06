import type { Display } from 'electron'

/** A captured display: the full-resolution bitmap for cropping plus a lighter copy for the overlay. */
export interface CaptureFrame {
  /** Lossless bitmap, kept in memory only until the selection is cropped. */
  png: Buffer
  /** JPEG data URL used as the overlay's background. */
  overlayDataUrl: string
  /** Pixel size of the bitmap that was actually returned (not the size that was requested). */
  width: number
  height: number
  display: Display
}

export interface ScreenGrabber {
  grabPrimary(): Promise<CaptureFrame>
}
