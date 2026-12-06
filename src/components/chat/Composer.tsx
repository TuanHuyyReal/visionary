import { ArrowUp, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { PROVIDER_LABELS } from '@shared/constants'
import type { AppSettings, ProviderMode, ProviderStatus } from '@shared/types'
import { ProviderSelector } from '@/components/model-selector/ProviderSelector'
import { Button, Kbd } from '@/components/ui/primitives'
import { cn } from '@/lib/format'

interface Props {
  mode: ProviderMode
  onModeChange: (mode: ProviderMode) => void
  status: ProviderStatus | null
  settings: AppSettings | null
  hasScreenshot: boolean
  streaming: boolean
  sending: boolean
  focusSignal: number
  onSend: (prompt: string) => Promise<boolean>
  onStop: () => void
  onOpenSettings: () => void
}

export function describeTarget(mode: ProviderMode, settings: AppSettings | null): string {
  const openai = `${PROVIDER_LABELS.openai}${settings ? ` (${settings.openaiModel})` : ''}`
  const gemini = `${PROVIDER_LABELS.gemini}${settings ? ` (${settings.geminiModel})` : ''}`
  return mode === 'openai' ? openai : mode === 'gemini' ? gemini : `${openai} and ${gemini}`
}

function missingProviders(mode: ProviderMode, status: ProviderStatus | null): string[] {
  if (!status) return []
  const needed = mode === 'compare' ? (['openai', 'gemini'] as const) : ([mode] as const)
  return needed.filter((p) => !status[p]).map((p) => PROVIDER_LABELS[p])
}

/** Prompt box, provider choice, and the line that says exactly where the screenshot will go. */
export function Composer(props: Props) {
  const { mode, status, settings, hasScreenshot, streaming, sending, focusSignal } = props
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const missing = missingProviders(mode, status)
  const canSend = text.trim().length > 0 && !streaming && !sending && missing.length === 0

  useEffect(() => ref.current?.focus(), [focusSignal])

  // Grow with the text, up to about eight lines.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`
  }, [text])

  const submit = async () => {
    if (!canSend) return
    const prompt = text.trim()
    setText('')
    const ok = await props.onSend(prompt)
    if (!ok) setText(prompt) // keep what the user typed when sending failed
  }

  return (
    <div className="border-t border-line bg-bg px-3 pb-3 pt-2.5">
      {hasScreenshot && (
        <p className="mb-2 text-xs text-dim" data-testid="send-disclosure">
          Sending this will upload the screenshot and your question to{' '}
          {describeTarget(mode, settings)}.
        </p>
      )}
      {missing.length > 0 && (
        <p className="mb-2 flex items-center gap-2 text-xs text-warn" role="status">
          <span>
            Add your {missing.join(' and ')} API key to use{' '}
            {mode === 'compare' ? 'Compare' : missing[0]}.
          </span>
          <button
            type="button"
            onClick={props.onOpenSettings}
            className="no-drag font-medium underline underline-offset-2"
          >
            Open settings
          </button>
        </p>
      )}
      <div className="rounded-xl border border-line bg-surface transition focus-within:border-accent">
        <textarea
          ref={ref}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit()
            }
          }}
          placeholder={hasScreenshot ? 'Ask about this screenshot' : 'Ask a question'}
          aria-label="Your question"
          className="block max-h-[168px] w-full resize-none bg-transparent px-3 pb-1 pt-2.5 outline-none placeholder:text-faint"
        />
        <div className="flex items-center justify-between gap-2 px-2 pb-2">
          <ProviderSelector
            value={mode}
            onChange={props.onModeChange}
            status={status}
            disabled={streaming}
          />
          <div className="flex items-center gap-2">
            <span className="hidden text-xs text-faint min-[400px]:inline">
              <Kbd>Enter</Kbd> to send
            </span>
            {streaming ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={props.onStop}
                icon={<Square className="size-3 fill-current" aria-hidden />}
              >
                Stop
              </Button>
            ) : (
              <button
                type="button"
                onClick={() => void submit()}
                disabled={!canSend}
                aria-label="Send"
                className={cn(
                  'no-drag grid size-7 place-items-center rounded-lg transition',
                  canSend
                    ? 'bg-accent text-accent-ink hover:brightness-110'
                    : 'bg-raised text-faint'
                )}
              >
                <ArrowUp className="size-4" aria-hidden />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
