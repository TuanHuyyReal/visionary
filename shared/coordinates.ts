import { AppException } from './errors'

export interface Size {
  width: number
  height: number
}

export interface Rect extends Size {
  x: number
  y: number
}

export interface OverlaySelection extends Rect {
  overlayWidth: number
  overlayHeight: number
}

/**
 * Converts a selection drawn in overlay (CSS/logical) pixels into integer pixel coordinates of the
 * captured bitmap.
 *
 * The ratio is derived from the bitmap that was actually returned and the overlay size that was
 * actually measured, so it stays correct at 100%, 125%, 150% or any fractional display scaling,
 * and when the capture API returns a bitmap of a different size than the one requested.
 */
export function mapSelectionToImage(selection: OverlaySelection, image: Size, minPixels = 1): Rect {
  const { overlayWidth, overlayHeight } = selection
  if (
    ![overlayWidth, overlayHeight, image.width, image.height].every(
      (n) => Number.isFinite(n) && n > 0
    )
  ) {
    throw new AppException(
      'SELECTION_INVALID',
      'The selection could not be read. Try capturing again.'
    )
  }
  if (![selection.x, selection.y, selection.width, selection.height].every(Number.isFinite)) {
    throw new AppException(
      'SELECTION_INVALID',
      'The selection could not be read. Try capturing again.'
    )
  }

  const scaleX = image.width / overlayWidth
  const scaleY = image.height / overlayHeight

  // Normalise drags that went right-to-left or bottom-to-top.
  const x1 = Math.min(selection.x, selection.x + selection.width)
  const y1 = Math.min(selection.y, selection.y + selection.height)
  const x2 = Math.max(selection.x, selection.x + selection.width)
  const y2 = Math.max(selection.y, selection.y + selection.height)

  const left = clamp(Math.round(x1 * scaleX), 0, image.width)
  const top = clamp(Math.round(y1 * scaleY), 0, image.height)
  const right = clamp(Math.round(x2 * scaleX), 0, image.width)
  const bottom = clamp(Math.round(y2 * scaleY), 0, image.height)

  const width = right - left
  const height = bottom - top
  if (width < minPixels || height < minPixels) {
    throw new AppException(
      'SELECTION_INVALID',
      'The selected area is too small. Drag a larger area.'
    )
  }
  return { x: left, y: top, width, height }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}
