export interface Point {
  x: number
  y: number
}

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** The rectangle spanned by two corner points, whichever direction the drag went. */
export function boxFromPoints(a: Point, b: Point): Box {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y)
  }
}

export function clampPoint(point: Point, width: number, height: number): Point {
  return { x: Math.min(Math.max(point.x, 0), width), y: Math.min(Math.max(point.y, 0), height) }
}

/** Size of a selection in real screen pixels, which differ from CSS pixels on scaled displays. */
export function physicalSize(
  box: Box,
  scaleX: number,
  scaleY: number
): { width: number; height: number } {
  return { width: Math.round(box.width * scaleX), height: Math.round(box.height * scaleY) }
}

/** True when the selection is large enough (in real pixels) to be a deliberate choice. */
export function isSelectable(
  box: Box | null,
  scaleX: number,
  scaleY: number,
  minPixels: number
): box is Box {
  if (!box) return false
  const size = physicalSize(box, scaleX, scaleY)
  return size.width >= minPixels && size.height >= minPixels
}

/**
 * Where to put the Cancel/Capture bar: just below the selection, or above it when there is no room,
 * or inside its bottom edge for selections that fill the screen. Always kept on screen.
 */
export function actionBarPosition(
  box: Box,
  viewport: { width: number; height: number },
  bar: { width: number; height: number },
  gap = 10
): { left: number; top: number } {
  const left = Math.min(
    Math.max(box.x + box.width - bar.width, 8),
    Math.max(viewport.width - bar.width - 8, 8)
  )
  const below = box.y + box.height + gap
  if (below + bar.height <= viewport.height - 8) return { left, top: below }
  const above = box.y - bar.height - gap
  if (above >= 8) return { left, top: above }
  return { left, top: Math.max(box.y + box.height - bar.height - gap, 8) }
}
