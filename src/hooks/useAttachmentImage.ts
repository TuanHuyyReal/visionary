import { useEffect, useState } from 'react'
import { api } from '@/lib/api'

const cache = new Map<string, Promise<string>>()

/** Loads a stored screenshot through the main process (the page never sees a file path). */
export function useAttachmentImage(
  attachmentId: string | null,
  variant: 'preview' | 'full' = 'preview'
) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!attachmentId) return
    const key = `${attachmentId}:${variant}`
    let cancelled = false
    let pending = cache.get(key)
    if (!pending) {
      pending = api.capture.getImage(attachmentId, variant)
      cache.set(key, pending)
      // A failed load should be retried next time rather than cached forever.
      pending.catch(() => cache.delete(key))
    }
    pending.then(
      (value) => !cancelled && setUrl(value),
      () => !cancelled && setFailed(true)
    )
    return () => {
      cancelled = true
    }
  }, [attachmentId, variant])

  return { url, failed }
}
