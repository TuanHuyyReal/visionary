import { X } from 'lucide-react'
import { useEffect } from 'react'
import { motion } from 'framer-motion'
import { useAttachmentImage } from '@/hooks/useAttachmentImage'
import { IconButton, Spinner } from '@/components/ui/primitives'

interface Props {
  /** A stored attachment to load at full size, or an image that is already available. */
  attachmentId?: string
  src?: string
  onClose: () => void
}

/** Full-size view of a screenshot. Escape or a click outside the image closes it. */
export function Lightbox({ attachmentId, src, onClose }: Props) {
  const loaded = useAttachmentImage(attachmentId && !src ? attachmentId : null, 'full')
  const url = src ?? loaded.url

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <motion.div
      className="no-drag fixed inset-0 z-50 grid place-items-center bg-black/80 p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      role="dialog"
      aria-modal
      aria-label="Screenshot preview"
    >
      <IconButton
        label="Close preview"
        className="absolute right-3 top-3 bg-black/50 text-white"
        onClick={onClose}
      >
        <X className="size-4" />
      </IconButton>
      {url ? (
        <img
          src={url}
          alt="Captured screenshot"
          className="max-h-full max-w-full rounded-md object-contain"
          onClick={(e) => e.stopPropagation()}
        />
      ) : (
        <Spinner />
      )}
    </motion.div>
  )
}
