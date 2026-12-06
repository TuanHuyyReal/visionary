import sharp from 'sharp'
import { AppException } from '@shared/errors'
import { IMAGE_CONFIG } from '@shared/constants'
import type { Rect } from '@shared/coordinates'

export interface ProcessedImage {
  buffer: Buffer
  mimeType: 'image/jpeg'
  width: number
  height: number
}

export interface ImageConfig {
  maxDimension: number
  jpegQuality: number
  maxBytes: number
  previewDimension: number
}

/** Cropping and optimisation for screenshots, built on Sharp. */
export class ImageProcessor {
  constructor(private readonly config: ImageConfig = IMAGE_CONFIG) {}

  /**
   * Crops `rect` (in pixels of the source bitmap), scales it down if it exceeds the configured
   * maximum dimension, and encodes it as JPEG. Chroma subsampling is disabled so small text and
   * thin lines stay crisp. If the result is still over the size limit, quality is lowered stepwise.
   */
  async cropAndOptimize(source: Buffer, rect: Rect): Promise<ProcessedImage> {
    if (source.length === 0) {
      throw new AppException('CAPTURE_EMPTY', 'The screen capture was empty. Try again.')
    }
    try {
      const cropped = sharp(source, { failOn: 'error' })
        .extract({ left: rect.x, top: rect.y, width: rect.width, height: rect.height })
        .resize({
          width: this.config.maxDimension,
          height: this.config.maxDimension,
          fit: 'inside',
          withoutEnlargement: true
        })
        .flatten({ background: '#ffffff' })

      for (const quality of this.qualitySteps()) {
        const { data, info } = await cropped
          .clone()
          .jpeg({ quality, chromaSubsampling: '4:4:4' })
          .toBuffer({ resolveWithObject: true })
        if (data.length <= this.config.maxBytes) {
          return { buffer: data, mimeType: 'image/jpeg', width: info.width, height: info.height }
        }
      }
      throw new AppException(
        'IMAGE_PROCESSING',
        'The selected area is too large to send. Select a smaller area.'
      )
    } catch (error) {
      if (error instanceof AppException) throw error
      throw new AppException(
        'IMAGE_PROCESSING',
        'The screenshot could not be processed. Try capturing again.'
      )
    }
  }

  /** A small JPEG data URL for showing the screenshot in the interface. */
  async toPreviewDataUrl(image: Buffer): Promise<string> {
    const preview = await sharp(image)
      .resize({
        width: this.config.previewDimension,
        height: this.config.previewDimension,
        fit: 'inside',
        withoutEnlargement: true
      })
      .jpeg({ quality: 82 })
      .toBuffer()
    return `data:image/jpeg;base64,${preview.toString('base64')}`
  }

  private qualitySteps(): number[] {
    const start = this.config.jpegQuality
    return [start, Math.max(start - 10, 60), Math.max(start - 20, 55)]
  }
}
