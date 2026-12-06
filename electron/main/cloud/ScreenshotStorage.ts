import { AppException } from '@shared/errors'
import type { SupabaseService } from './SupabaseService'
import { cloudException } from './errors'

export const SCREENSHOT_BUCKET = 'screenshots'

/** Remote copy of sent screenshots. Only used when the user turned on screenshot sync. */
export interface RemoteScreenshots {
  upload(path: string, data: Buffer, mimeType: string): Promise<void>
  download(path: string): Promise<Buffer>
  remove(paths: string[]): Promise<void>
}

/** Object path inside the bucket. The first folder is the owner's ID, which the storage policies check. */
export function screenshotPath(userId: string, sessionId: string, attachmentId: string): string {
  return `${userId}/${sessionId}/${attachmentId}.jpg`
}

export class SupabaseScreenshotStorage implements RemoteScreenshots {
  constructor(private readonly cloud: SupabaseService) {}

  async upload(path: string, data: Buffer, mimeType: string): Promise<void> {
    await this.cloud.requireUserId()
    const { error } = await this.bucket().upload(path, data, {
      contentType: mimeType,
      upsert: false
    })
    if (error) throw this.failure(error, 'The screenshot could not be uploaded.')
  }

  async download(path: string): Promise<Buffer> {
    await this.cloud.requireUserId()
    const { data, error } = await this.bucket().download(path)
    if (error || !data) throw this.failure(error, 'The screenshot could not be downloaded.')
    return Buffer.from(await data.arrayBuffer())
  }

  async remove(paths: string[]): Promise<void> {
    if (paths.length === 0) return
    await this.cloud.requireUserId()
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await this.bucket().remove(paths.slice(i, i + 100))
      if (error) throw this.failure(error, 'Synced screenshots could not be deleted.')
    }
  }

  private bucket() {
    return this.cloud.client().storage.from(SCREENSHOT_BUCKET)
  }

  private failure(error: unknown, message: string): AppException {
    const mapped = cloudException(error, message)
    // Storage failures that are not network or auth problems get their own code.
    return mapped.code === 'DATABASE' ? new AppException('STORAGE_FAILED', message) : mapped
  }
}
