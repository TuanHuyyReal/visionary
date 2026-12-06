import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { ImageProcessor } from '../../electron/main/capture/ImageProcessor'
import { solidPng, splitPng } from './helpers'

const processor = new ImageProcessor()

describe('ImageProcessor', () => {
  it('crops exactly the requested region', async () => {
    const source = await splitPng(400, 200) // left half red, right half blue
    const result = await processor.cropAndOptimize(source, {
      x: 200,
      y: 0,
      width: 200,
      height: 200
    })
    expect(result.width).toBe(200)
    expect(result.height).toBe(200)
    const { data } = await sharp(result.buffer).raw().toBuffer({ resolveWithObject: true })
    expect(data[0]).toBeLessThan(40) // red channel of a blue pixel
    expect(data[2]).toBeGreaterThan(200) // blue channel
  })

  it('crops the red half when asked for the left side', async () => {
    const source = await splitPng(400, 200)
    const result = await processor.cropAndOptimize(source, { x: 0, y: 0, width: 150, height: 100 })
    const { data } = await sharp(result.buffer).raw().toBuffer({ resolveWithObject: true })
    expect(data[0]).toBeGreaterThan(200)
    expect(data[2]).toBeLessThan(40)
  })

  it('scales oversized selections down to the configured maximum, keeping aspect ratio', async () => {
    const source = await solidPng(3200, 1600)
    const result = await processor.cropAndOptimize(source, {
      x: 0,
      y: 0,
      width: 3200,
      height: 1600
    })
    expect(result.width).toBe(2000)
    expect(result.height).toBe(1000)
  })

  it('never enlarges small selections', async () => {
    const source = await solidPng(800, 600)
    const result = await processor.cropAndOptimize(source, { x: 10, y: 10, width: 100, height: 50 })
    expect([result.width, result.height]).toEqual([100, 50])
  })

  it('produces JPEG output with the matching mime type', async () => {
    const result = await processor.cropAndOptimize(await solidPng(200, 200), {
      x: 0,
      y: 0,
      width: 100,
      height: 100
    })
    expect(result.mimeType).toBe('image/jpeg')
    expect((await sharp(result.buffer).metadata()).format).toBe('jpeg')
  })

  it('honours a custom configuration', async () => {
    const small = new ImageProcessor({
      maxDimension: 64,
      jpegQuality: 70,
      maxBytes: 1_000_000,
      previewDimension: 32
    })
    const result = await small.cropAndOptimize(await solidPng(640, 320), {
      x: 0,
      y: 0,
      width: 640,
      height: 320
    })
    expect([result.width, result.height]).toEqual([64, 32])
  })

  it('rejects empty input, out-of-bounds crops and corrupt data with friendly errors', async () => {
    await expect(
      processor.cropAndOptimize(Buffer.alloc(0), { x: 0, y: 0, width: 5, height: 5 })
    ).rejects.toMatchObject({
      code: 'CAPTURE_EMPTY'
    })
    await expect(
      processor.cropAndOptimize(await solidPng(100, 100), { x: 90, y: 90, width: 50, height: 50 })
    ).rejects.toMatchObject({ code: 'IMAGE_PROCESSING' })
    await expect(
      processor.cropAndOptimize(Buffer.from('not an image'), { x: 0, y: 0, width: 5, height: 5 })
    ).rejects.toMatchObject({ code: 'IMAGE_PROCESSING' })
  })

  it('fails with a clear message when the image cannot fit under the size limit', async () => {
    const tiny = new ImageProcessor({
      maxDimension: 2000,
      jpegQuality: 85,
      maxBytes: 10,
      previewDimension: 100
    })
    await expect(
      tiny.cropAndOptimize(await solidPng(200, 200), { x: 0, y: 0, width: 200, height: 200 })
    ).rejects.toMatchObject({
      code: 'IMAGE_PROCESSING'
    })
  })

  it('builds a preview data URL no larger than the preview dimension', async () => {
    const url = await processor.toPreviewDataUrl(await solidPng(3000, 1500))
    expect(url.startsWith('data:image/jpeg;base64,')).toBe(true)
    const meta = await sharp(Buffer.from(url.split(',')[1] as string, 'base64')).metadata()
    expect(meta.width).toBe(960)
  })
})
