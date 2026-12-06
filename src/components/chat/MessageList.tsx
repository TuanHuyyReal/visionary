import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import type { AttachmentRef } from '@shared/types'
import type { Turn } from '@/features/conversation/turns'
import { useAttachmentImage } from '@/hooks/useAttachmentImage'
import { AnswerBlock } from './AnswerBlock'
import { Lightbox } from './Lightbox'

function UserTurn({ text, attachment }: { text: string; attachment: AttachmentRef | undefined }) {
  const [open, setOpen] = useState(false)
  const { url } = useAttachmentImage(attachment?.id ?? null, 'preview')
  return (
    <div className="ml-auto max-w-[92%] rounded-xl rounded-br-sm border border-line bg-raised px-3 py-2">
      {attachment && url && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="no-drag mb-2 block overflow-hidden rounded-md"
          aria-label="Enlarge screenshot"
        >
          <img
            src={url}
            alt="Screenshot you sent"
            className="max-h-32 w-auto max-w-full object-contain"
          />
        </button>
      )}
      <p className="selectable whitespace-pre-wrap break-words">{text}</p>
      <AnimatePresence>
        {open && attachment && (
          <Lightbox attachmentId={attachment.id} onClose={() => setOpen(false)} />
        )}
      </AnimatePresence>
    </div>
  )
}

interface Props {
  turns: Turn[]
  attachments: AttachmentRef[]
  onOpenSettings: () => void
}

/** The conversation. Sticks to the bottom while an answer streams, unless the user scrolled up. */
export function MessageList({ turns, attachments, onOpenSettings }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)

  useEffect(() => {
    const el = scroller.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  })

  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
      }}
      className="min-h-0 flex-1 overflow-y-auto px-3 py-3"
      aria-live="polite"
      aria-label="Conversation"
    >
      <div className="flex flex-col gap-5">
        {turns.map((turn) => (
          <motion.div
            key={turn.key}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18 }}
          >
            {turn.kind === 'user' ? (
              <UserTurn
                text={turn.message.content}
                attachment={attachments.find((a) => a.messageId === turn.message.id)}
              />
            ) : (
              <AnswerBlock answers={turn.answers} onOpenSettings={onOpenSettings} />
            )}
          </motion.div>
        ))}
      </div>
    </div>
  )
}
