import { ScanLine } from 'lucide-react'
import { formatAccelerator } from '@shared/accelerator'
import { Button, Kbd } from '@/components/ui/primitives'

/** Shown before anything has been captured: how to start. */
export function EmptyState({
  shortcut,
  onCapture,
  busy
}: {
  shortcut: string
  onCapture: () => void
  busy: boolean
}) {
  return (
    <div className="grid flex-1 place-items-center px-8 text-center">
      <div className="max-w-xs">
        <div className="mx-auto mb-4 grid size-11 place-items-center rounded-xl border border-line bg-surface text-accent">
          <ScanLine className="size-5" aria-hidden />
        </div>
        <h2 className="text-[15px] font-semibold">See it. Ask it. Understand it.</h2>
        <p className="mt-1.5 text-dim">
          Press{' '}
          {formatAccelerator(shortcut)
            .split(' + ')
            .map((key, i) => (
              <span key={key}>
                {i > 0 && <span className="text-faint"> + </span>}
                <Kbd>{key}</Kbd>
              </span>
            ))}{' '}
          in any app, drag over the part of the screen you want to ask about, then type your
          question.
        </p>
        <Button
          variant="primary"
          className="mt-4"
          icon={<ScanLine className="size-4" aria-hidden />}
          onClick={onCapture}
          busy={busy}
        >
          Capture screen
        </Button>
      </div>
    </div>
  )
}
