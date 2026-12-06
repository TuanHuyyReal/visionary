import { TriangleAlert } from 'lucide-react'
import { motion } from 'framer-motion'
import { useState } from 'react'
import { PROVIDER_LABELS } from '@shared/constants'
import type { Provider } from '@shared/types'
import type { Answer } from '@/features/conversation/turns'
import { CopyButton } from '@/components/markdown/CodeBlock'
import { MarkdownRenderer } from '@/components/markdown/MarkdownRenderer'
import { Spinner } from '@/components/ui/primitives'
import { cn } from '@/lib/format'
import { ErrorNote } from './ErrorNote'

function AnswerBody({ answer, onOpenSettings }: { answer: Answer; onOpenSettings: () => void }) {
  if (answer.status === 'error' && answer.error)
    return <ErrorNote error={answer.error} onOpenSettings={onOpenSettings} />
  if (answer.status === 'streaming' && !answer.text) {
    return (
      <p className="flex items-center gap-2 text-dim" role="status">
        <Spinner className="size-3.5" /> Reading the screenshot
      </p>
    )
  }
  return (
    <div>
      <MarkdownRenderer text={answer.text} />
      {answer.status === 'streaming' && <span className="caret" aria-hidden />}
      {answer.unsaved && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-warn">
          <TriangleAlert className="size-3.5" aria-hidden /> This answer could not be saved to your
          account.
        </p>
      )}
    </div>
  )
}

function Header({ answer }: { answer: Answer }) {
  return (
    <div className="mb-1.5 flex items-center gap-2 text-xs text-faint">
      <span className="font-medium text-dim">{PROVIDER_LABELS[answer.provider]}</span>
      {answer.model && <span className="truncate font-mono">{answer.model}</span>}
      <span className="ml-auto">
        {answer.text && answer.status !== 'error' && (
          <CopyButton text={answer.text} label="Copy response" />
        )}
      </span>
    </div>
  )
}

/**
 * One block of answers for a question. A single provider shows its answer directly; Compare mode
 * shows switchable tabs so a narrow window never has to squeeze two columns.
 */
export function AnswerBlock({
  answers,
  onOpenSettings
}: {
  answers: Answer[]
  onOpenSettings: () => void
}) {
  const [selected, setSelected] = useState<Provider | null>(null)
  const current = answers.find((a) => a.provider === selected) ?? answers[0]
  if (!current) return null

  if (answers.length === 1) {
    return (
      <div>
        <Header answer={current} />
        <AnswerBody answer={current} onOpenSettings={onOpenSettings} />
      </div>
    )
  }

  return (
    <div>
      <div
        role="tablist"
        aria-label="Compare answers"
        className="relative mb-2 flex gap-1 border-b border-line"
      >
        {answers.map((answer) => {
          const active = answer.provider === current.provider
          return (
            <button
              key={answer.provider}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => setSelected(answer.provider)}
              className={cn(
                'no-drag relative -mb-px flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium transition',
                active ? 'text-ink' : 'text-dim hover:text-ink'
              )}
            >
              {answer.status === 'streaming' ? (
                <Spinner className="size-3" />
              ) : answer.status === 'error' ? (
                <TriangleAlert className="size-3 text-danger" aria-label="Failed" />
              ) : (
                <span className="size-1.5 rounded-full bg-ok" aria-label="Done" />
              )}
              {PROVIDER_LABELS[answer.provider]}
              {active && (
                <motion.span
                  layoutId="compare-tab"
                  className="absolute inset-x-0 bottom-0 h-0.5 bg-accent"
                />
              )}
            </button>
          )
        })}
      </div>
      <div role="tabpanel">
        <Header answer={current} />
        <AnswerBody answer={current} onOpenSettings={onOpenSettings} />
      </div>
    </div>
  )
}
