import { Loader2 } from 'lucide-react'
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/lib/format'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent text-accent-ink hover:brightness-110 disabled:opacity-40',
  secondary: 'bg-raised text-ink border border-line hover:border-line-strong disabled:opacity-40',
  ghost: 'text-dim hover:text-ink hover:bg-raised disabled:opacity-40',
  danger: 'bg-raised text-danger border border-line hover:border-danger disabled:opacity-40'
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: 'sm' | 'md'
  busy?: boolean
  icon?: ReactNode
}

export function Button({
  variant = 'secondary',
  size = 'md',
  busy,
  icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      className={cn(
        'no-drag inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium transition disabled:cursor-not-allowed',
        size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3',
        VARIANTS[variant],
        className
      )}
      {...rest}
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  )
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  active?: boolean
}

export function IconButton({ label, active, className, children, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'no-drag grid size-7 shrink-0 place-items-center rounded-md text-dim transition hover:bg-raised hover:text-ink disabled:opacity-40',
        active && 'bg-raised text-ink',
        className
      )}
      {...rest}
    >
      {children}
    </button>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-4 animate-spin text-dim', className)} aria-label="Loading" />
}

interface ToggleProps {
  checked: boolean
  onChange: (value: boolean) => void
  label: string
  disabled?: boolean
}

export function Toggle({ checked, onChange, label, disabled }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'no-drag relative h-5 w-9 shrink-0 rounded-full border transition disabled:opacity-40',
        checked ? 'border-accent bg-accent' : 'border-line-strong bg-raised'
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 size-3.5 rounded-full transition-all',
          checked ? 'left-[1.1rem] bg-accent-ink' : 'left-0.5 bg-dim'
        )}
      />
    </button>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-line-strong bg-raised px-1.5 py-px font-mono text-[11px] text-dim">
      {children}
    </kbd>
  )
}

/** A destructive action that needs a second click within a few seconds. */
export function ConfirmButton({
  label,
  confirmLabel = 'Click again to confirm',
  onConfirm,
  busy,
  icon,
  size = 'sm',
  ariaLabel
}: {
  label: string
  /** Accessible name for icon-only use, where `label` is empty. */
  ariaLabel?: string
  confirmLabel?: string
  onConfirm: () => void | Promise<void>
  busy?: boolean
  icon?: ReactNode
  size?: 'sm' | 'md'
}) {
  const [armed, setArmed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <Button
      variant="danger"
      size={size}
      busy={busy}
      icon={icon}
      aria-label={armed ? confirmLabel : label || ariaLabel}
      onClick={() => {
        if (!armed) {
          setArmed(true)
          timer.current = setTimeout(() => setArmed(false), 3500)
          return
        }
        clearTimeout(timer.current)
        setArmed(false)
        void onConfirm()
      }}
    >
      {armed ? confirmLabel : label}
    </Button>
  )
}

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" className={className} aria-hidden>
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="38"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M148 204v-44a12 12 0 0 1 12-12h44" />
        <path d="M308 148h44a12 12 0 0 1 12 12v44" />
        <path d="M364 308v44a12 12 0 0 1-12 12h-44" />
        <path d="M204 364h-44a12 12 0 0 1-12-12v-44" />
      </g>
      <circle cx="256" cy="256" r="32" fill="currentColor" />
    </svg>
  )
}

export const inputClass =
  'no-drag h-8 w-full rounded-md border border-line bg-surface px-2.5 outline-none transition placeholder:text-faint focus:border-accent disabled:opacity-50'

/** A labelled setting: name and explanation on the left, the control on the right. */
export function SettingRow({
  label,
  description,
  children,
  stacked
}: {
  label: string
  description?: ReactNode
  children: ReactNode
  /** Put the control under the text instead of beside it (for wide controls). */
  stacked?: boolean
}) {
  return (
    <div
      className={cn(
        'border-b border-line py-3.5 last:border-b-0',
        stacked ? 'block' : 'flex items-center justify-between gap-6'
      )}
    >
      <div className={cn('min-w-0', !stacked && 'flex-1')}>
        <div className="font-medium">{label}</div>
        {description && (
          <div className="mt-0.5 text-xs leading-relaxed text-dim">{description}</div>
        )}
      </div>
      <div className={cn(stacked ? 'mt-2.5' : 'shrink-0')}>{children}</div>
    </div>
  )
}

/** A small segmented control for choosing one of a few options. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="no-drag inline-flex rounded-lg border border-line bg-surface p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            'h-6 rounded-md px-2.5 text-xs font-medium transition',
            option.value === value ? 'bg-raised text-ink' : 'text-dim hover:text-ink'
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
