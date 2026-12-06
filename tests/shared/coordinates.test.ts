import { describe, expect, it } from 'vitest'
import { mapSelectionToImage } from '@shared/coordinates'

const sel = (
  x: number,
  y: number,
  width: number,
  height: number,
  overlayWidth: number,
  overlayHeight: number
) => ({
  x,
  y,
  width,
  height,
  overlayWidth,
  overlayHeight
})

describe('mapSelectionToImage', () => {
  it('is the identity at 100% scaling', () => {
    const rect = mapSelectionToImage(sel(100, 50, 400, 300, 1920, 1080), {
      width: 1920,
      height: 1080
    })
    expect(rect).toEqual({ x: 100, y: 50, width: 400, height: 300 })
  })

  it('scales by 1.25 at 125% display scaling', () => {
    // 1920x1080 panel at 125% has a 1536x864 logical overlay.
    const rect = mapSelectionToImage(sel(100, 100, 300, 200, 1536, 864), {
      width: 1920,
      height: 1080
    })
    expect(rect).toEqual({ x: 125, y: 125, width: 375, height: 250 })
  })

  it('scales by 1.5 at 150% display scaling', () => {
    const rect = mapSelectionToImage(sel(200, 100, 400, 300, 1280, 720), {
      width: 1920,
      height: 1080
    })
    expect(rect).toEqual({ x: 300, y: 150, width: 600, height: 450 })
  })

  it('uses the bitmap that was actually returned, not the one that was requested', () => {
    // Overlay is 1920x1080 logical, but the capture API handed back 2560x1440 pixels.
    const rect = mapSelectionToImage(sel(0, 0, 1920, 1080, 1920, 1080), {
      width: 2560,
      height: 1440
    })
    expect(rect).toEqual({ x: 0, y: 0, width: 2560, height: 1440 })
  })

  it('handles non-integer ratios with rounding', () => {
    const rect = mapSelectionToImage(sel(10, 10, 100, 100, 1707, 960), {
      width: 2560,
      height: 1440
    })
    expect(rect.width).toBe(Math.round(110 * 1.4997) - Math.round(10 * 1.4997))
    expect(Number.isInteger(rect.x) && Number.isInteger(rect.y)).toBe(true)
  })

  it('normalises drags made right-to-left and bottom-to-top', () => {
    const rect = mapSelectionToImage(sel(500, 400, -300, -200, 1000, 800), {
      width: 1000,
      height: 800
    })
    expect(rect).toEqual({ x: 200, y: 200, width: 300, height: 200 })
  })

  it('clamps selections that extend past the screen', () => {
    const rect = mapSelectionToImage(sel(900, 700, 400, 400, 1000, 800), {
      width: 1000,
      height: 800
    })
    expect(rect).toEqual({ x: 900, y: 700, width: 100, height: 100 })
  })

  it('rejects zero-sized and too-small selections', () => {
    expect(() =>
      mapSelectionToImage(sel(10, 10, 0, 50, 1000, 800), { width: 1000, height: 800 }, 8)
    ).toThrow(/too small/)
    expect(() =>
      mapSelectionToImage(sel(10, 10, 5, 50, 1000, 800), { width: 1000, height: 800 }, 8)
    ).toThrow(/too small/)
  })

  it('rejects invalid numbers', () => {
    expect(() =>
      mapSelectionToImage(sel(Number.NaN, 0, 10, 10, 100, 100), { width: 100, height: 100 })
    ).toThrow()
    expect(() =>
      mapSelectionToImage(sel(0, 0, 10, 10, 0, 100), { width: 100, height: 100 })
    ).toThrow()
    expect(() =>
      mapSelectionToImage(sel(0, 0, 10, 10, 100, 100), { width: 0, height: 100 })
    ).toThrow()
  })
})
