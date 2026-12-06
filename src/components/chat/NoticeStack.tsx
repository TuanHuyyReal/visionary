import { AnimatePresence, motion } from 'framer-motion'
import { CircleAlert, Info, TriangleAlert, X } from 'lucide-react'
import { useEffect } from 'react'
import { useAssistantStore, type Notice } from '@/stores/assistantStore'
import { IconButton } from '@/components/ui/primitives'
import { cn } from '@/lib/format'

const ICONS = { info: Info, warning: TriangleAlert, error: CircleAlert }
const TONES = { info: 'text-dim', warning: 'text-warn', error: 'text-danger' }

function NoticeItem({ notice }: { notice: Notice }) {
  const dismiss = useAssistantStore((s) => s.dismissNotice)
  const Icon = ICONS[notice.level]
  // Errors stay until dismissed; lighter messages go away on their own.
  useEffect(() => {
    if (notice.level === 'error') return
    const timer = setTimeout(() => dismiss(notice.id), 8000)
    return () => clearTimeout(timer)
  }, [notice, dismiss])
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0 }}
      role={notice.level === 'error' ? 'alert' : 'status'}
      className="no-drag flex items-start gap-2 rounded-lg border border-line-strong bg-raised p-2.5 text-sm shadow-lg"
    >
      <Icon className={cn('mt-0.5 size-4 shrink-0', TONES[notice.level])} aria-hidden />
      <p className="selectable min-w-0 flex-1">{notice.message}</p>
      <IconButton label="Dismiss" className="-my-1 -mr-1 size-6" onClick={() => dismiss(notice.id)}>
        <X className="size-3.5" />
      </IconButton>
    </motion.div>
  )
}

export function NoticeStack() {
  const notices = useAssistantStore((s) => s.notices)
  return (
    <div className="pointer-events-none absolute inset-x-3 top-12 z-40 flex flex-col gap-2 [&>*]:pointer-events-auto">
      <AnimatePresence initial={false}>
        {notices.map((notice) => (
          <NoticeItem key={notice.id} notice={notice} />
        ))}
      </AnimatePresence>
    </div>
  )
}
