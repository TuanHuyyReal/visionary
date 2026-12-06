import { Columns2 } from 'lucide-react'
import type { ProviderMode, ProviderStatus } from '@shared/types'
import { PROVIDER_LABELS } from '@shared/constants'
import { cn } from '@/lib/format'

const OPTIONS: Array<{ value: ProviderMode; label: string }> = [
  { value: 'openai', label: PROVIDER_LABELS.openai },
  { value: 'gemini', label: PROVIDER_LABELS.gemini },
  { value: 'compare', label: 'Compare' }
]

interface Props {
  value: ProviderMode
  onChange: (mode: ProviderMode) => void
  status: ProviderStatus | null
  disabled?: boolean
}

/** Segmented control for OpenAI, Gemini or both. A dot shows whether that provider has a key. */
export function ProviderSelector({ value, onChange, status, disabled }: Props) {
  const configured = (mode: ProviderMode) =>
    !status ? true : mode === 'compare' ? status.openai && status.gemini : status[mode]

  return (
    <div
      role="radiogroup"
      aria-label="AI provider"
      className="no-drag inline-flex rounded-lg border border-line bg-surface p-0.5"
    >
      {OPTIONS.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition disabled:opacity-50',
              selected ? 'bg-raised text-ink' : 'text-dim hover:text-ink'
            )}
          >
            {option.value === 'compare' ? (
              <Columns2 className="size-3" aria-hidden />
            ) : (
              <span
                aria-hidden
                className={cn(
                  'size-1.5 rounded-full',
                  configured(option.value) ? 'bg-ok' : 'bg-faint'
                )}
              />
            )}
            {option.label}
            {!configured(option.value) && <span className="sr-only"> (no API key)</span>}
          </button>
        )
      })}
    </div>
  )
}
