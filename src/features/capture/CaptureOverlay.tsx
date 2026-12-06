import { Check, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { IMAGE_CONFIG } from '@shared/constants'
import type { OverlayFrame } from '@shared/types'
import { api } from '@/lib/api'
import {
  actionBarPosition,
  boxFromPoints,
  clampPoint,
  isSelectable,
  physicalSize,
  type Box,
  type Point
} from './selection'

const BAR = { width: 200, height: 36 }

/**
 * Fullscreen region picker. The screenshot is drawn as the background, dimmed everywhere except the
 * selection. Coordinates are reported in CSS pixels together with the overlay's size; the main
 * process converts them to bitmap pixels using the real bitmap dimensions.
 */
export default function CaptureOverlay() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const image = useRef<HTMLImageElement | null>(null)
  const start = useRef<Point | null>(null)
  const pointer = useRef<Point | null>(null)
  const frameRequest = useRef(0)
  const [frame, setFrame] = useState<OverlayFrame | null>(null)
  const [box, setBox] = useState<Box | null>(null)
  const [dragging, setDragging] = useState(false)
  const boxRef = useRef<Box | null>(null)
  const draggingRef = useRef(false)

  const scaleX = frame ? frame.imageWidth / window.innerWidth : 1
  const scaleY = frame ? frame.imageHeight / window.innerHeight : 1
  const valid = isSelectable(box, scaleX, scaleY, IMAGE_CONFIG.minSelectionPixels)

  const draw = useCallback(() => {
    frameRequest.current = 0
    const el = canvas.current
    const img = image.current
    if (!el || !img) return
    const dpr = window.devicePixelRatio || 1
    const w = window.innerWidth
    const h = window.innerHeight
    if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
      el.width = Math.round(w * dpr)
      el.height = Math.round(h * dpr)
    }
    const ctx = el.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.imageSmoothingQuality = 'high'

    ctx.drawImage(img, 0, 0, w, h)
    ctx.fillStyle = 'rgba(8, 8, 14, 0.55)'
    ctx.fillRect(0, 0, w, h)

    const selection = boxRef.current
    if (selection && selection.width > 0 && selection.height > 0) {
      // Bring the selected area back to full brightness.
      ctx.save()
      ctx.beginPath()
      ctx.rect(selection.x, selection.y, selection.width, selection.height)
      ctx.clip()
      ctx.drawImage(img, 0, 0, w, h)
      ctx.restore()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = '#a9a4ff'
      ctx.strokeRect(
        selection.x + 0.5,
        selection.y + 0.5,
        selection.width - 1,
        selection.height - 1
      )
      ctx.fillStyle = '#a9a4ff'
      for (const [cx, cy] of [
        [selection.x, selection.y],
        [selection.x + selection.width, selection.y],
        [selection.x, selection.y + selection.height],
        [selection.x + selection.width, selection.y + selection.height]
      ] as const) {
        ctx.fillRect(cx - 3, cy - 3, 6, 6)
      }
    }

    // A subtle crosshair while choosing, so the exact start point is easy to place.
    const p = pointer.current
    if (p && (!selection || draggingRef.current)) {
      ctx.save()
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)'
      ctx.lineWidth = 1
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(Math.round(p.x) + 0.5, 0)
      ctx.lineTo(Math.round(p.x) + 0.5, h)
      ctx.moveTo(0, Math.round(p.y) + 0.5)
      ctx.lineTo(w, Math.round(p.y) + 0.5)
      ctx.stroke()
      ctx.restore()
    }
  }, [])

  const schedule = useCallback(() => {
    if (!frameRequest.current) frameRequest.current = requestAnimationFrame(draw)
  }, [draw])

  const cancel = useCallback(() => void api.overlay.cancel().catch(() => undefined), [])

  const confirm = useCallback(() => {
    const selection = boxRef.current
    if (!selection) return
    void api.overlay
      .submit({ ...selection, overlayWidth: window.innerWidth, overlayHeight: window.innerHeight })
      .catch(cancel)
  }, [cancel])

  // Load the screenshot, and only then ask for the window to be shown.
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const loaded = await api.overlay.getFrame()
        const img = new Image()
        img.src = loaded.dataUrl
        await img.decode()
        if (!alive) return
        image.current = img
        setFrame(loaded)
        draw()
        await api.overlay.ready()
      } catch {
        cancel()
      }
    })()
    return () => {
      alive = false
      cancelAnimationFrame(frameRequest.current)
    }
  }, [draw, cancel])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel()
      else if (
        event.key === 'Enter' &&
        isSelectable(boxRef.current, scaleX, scaleY, IMAGE_CONFIG.minSelectionPixels)
      )
        confirm()
    }
    const onResize = () => schedule()
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
    }
  }, [cancel, confirm, schedule, scaleX, scaleY])

  const pointAt = (event: React.PointerEvent): Point =>
    clampPoint({ x: event.clientX, y: event.clientY }, window.innerWidth, window.innerHeight)

  const setSelection = (next: Box | null) => {
    boxRef.current = next
    setBox(next)
    schedule()
  }

  const onPointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    start.current = pointAt(event)
    draggingRef.current = true
    setDragging(true)
    setSelection(null)
  }

  const onPointerMove = (event: React.PointerEvent) => {
    pointer.current = pointAt(event)
    if (draggingRef.current && start.current)
      setSelection(boxFromPoints(start.current, pointer.current))
    else schedule()
  }

  const onPointerUp = () => {
    draggingRef.current = false
    setDragging(false)
    // A plain click, or a drag too small to mean anything, clears the selection.
    if (!isSelectable(boxRef.current, scaleX, scaleY, IMAGE_CONFIG.minSelectionPixels))
      setSelection(null)
    else schedule()
  }

  const size = box && frame ? physicalSize(box, scaleX, scaleY) : null
  const bar =
    box && valid && !dragging
      ? actionBarPosition(box, { width: window.innerWidth, height: window.innerHeight }, BAR)
      : null

  return (
    <div
      className="fixed inset-0 select-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      role="application"
      aria-label="Select an area of the screen to capture"
    >
      <canvas ref={canvas} className="absolute inset-0 size-full" />

      {frame && !box && (
        <div className="pointer-events-none absolute left-1/2 top-6 -translate-x-1/2 rounded-full border border-white/15 bg-black/70 px-4 py-1.5 text-[13px] text-white/90 backdrop-blur">
          Drag to select an area · <b className="font-semibold">Esc</b> to cancel
        </div>
      )}

      {box && size && box.width > 0 && (
        <div
          className="pointer-events-none absolute rounded bg-black/75 px-1.5 py-0.5 font-mono text-[11px] text-white"
          style={{ left: box.x, top: Math.max(box.y - 24, 4) }}
        >
          {size.width} × {size.height}
        </div>
      )}

      {bar && (
        <div
          className="absolute flex gap-2"
          style={{ left: bar.left, top: bar.top, width: BAR.width, height: BAR.height }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={cancel}
            className="flex h-full flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-black/75 text-[13px] font-medium text-white backdrop-blur hover:bg-black/90"
          >
            <X className="size-3.5" aria-hidden /> Cancel
          </button>
          <button
            type="button"
            onClick={confirm}
            autoFocus
            className="flex h-full flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#a9a4ff] text-[13px] font-semibold text-[#11111a] hover:brightness-110"
          >
            <Check className="size-3.5" aria-hidden /> Capture
          </button>
        </div>
      )}
    </div>
  )
}
