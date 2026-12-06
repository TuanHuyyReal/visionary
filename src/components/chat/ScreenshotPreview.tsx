import { Maximize2, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import type { AttachmentPreview } from '@shared/types'
import { Lightbox } from './Lightbox'
import { Button } from '@/components/ui/primitives'

interface Props {
  attachment: AttachmentPreview
  onRecapture: () => void
  onRemove: () => void
  disabled?: boolean
}

/** The captured screenshot waiting to be sent, with enlarge, recapture and remove. */
export function ScreenshotPreview({ attachment, onRecapture, onRemove, disabled }: Props) {
  const [open, setOpen] = useState(false)
  return (
    <section
      aria-label="Captured screenshot"
      className="rounded-lg border border-line bg-surface p-2"
    >
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="no-drag group relative block w-full overflow-hidden rounded-md bg-code"
        aria-label="Enlarge screenshot"
      >
        <img
          src={attachment.previewDataUrl}
          alt="Captured screenshot"
          className="mx-auto max-h-40 w-auto max-w-full object-contain"
        />
        <span className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded bg-black/60 text-white opacity-0 transition group-hover:opacity-100">
          <Maximize2 className="size-3.5" aria-hidden />
        </span>
      </button>
      <div className="mt-2 flex items-center gap-1.5">
        <span className="mr-auto text-xs text-faint">
          {attachment.width} × {attachment.height} px
        </span>
        <Button
          size="sm"
          variant="ghost"
          icon={<RefreshCw className="size-3.5" aria-hidden />}
          onClick={onRecapture}
          disabled={disabled}
        >
          Recapture
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={<Trash2 className="size-3.5" aria-hidden />}
          onClick={onRemove}
          disabled={disabled}
        >
          Remove
        </Button>
      </div>
      <AnimatePresence>
        {open && <Lightbox src={attachment.previewDataUrl} onClose={() => setOpen(false)} />}
      </AnimatePresence>
    </section>
  )
}
