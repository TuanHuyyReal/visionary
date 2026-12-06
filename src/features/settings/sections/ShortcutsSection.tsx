import { useEffect, useState } from 'react'
import { acceleratorFromEvent, formatAccelerator, isValidAccelerator } from '@shared/accelerator'
import type { SettingsState, ShortcutState } from '@shared/types'
import { Button, SettingRow } from '@/components/ui/primitives'
import { messageOf } from '@/lib/api'
import { cn } from '@/lib/format'
import { useSettingsStore } from '@/stores/settingsStore'

function Recorder({
  label,
  description,
  state,
  onChange
}: {
  label: string
  description: string
  state: ShortcutState
  onChange: (accelerator: string) => Promise<void>
}) {
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!recording) return
    const onKey = async (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') return setRecording(false)
      const accelerator = acceleratorFromEvent(event)
      if (!accelerator) return // still holding only modifiers
      setRecording(false)
      if (!isValidAccelerator(accelerator))
        return setError('That key combination is not supported.')
      try {
        setError(null)
        await onChange(accelerator)
      } catch (e) {
        setError(messageOf(e))
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording, onChange])

  const problem = error ?? state.error
  return (
    <SettingRow label={label} description={description}>
      <div className="flex flex-col items-end gap-1.5">
        <Button
          variant="secondary"
          onClick={() => {
            setError(null)
            setRecording((v) => !v)
          }}
          className={cn('min-w-44 font-mono', recording && 'border-accent text-accent')}
          aria-label={`${label}: ${formatAccelerator(state.accelerator)}. Click to change.`}
        >
          {recording ? 'Press the new shortcut' : formatAccelerator(state.accelerator)}
        </Button>
        {problem && (
          <span role="alert" className="max-w-64 text-right text-xs text-danger">
            {problem}
          </span>
        )}
      </div>
    </SettingRow>
  )
}

export function ShortcutsSection({ state }: { state: SettingsState }) {
  const update = useSettingsStore((s) => s.update)
  return (
    <div>
      <p className="mb-2 text-dim">
        Click a shortcut, then press the keys you want. If another application already uses it,
        Visionary keeps the current one and tells you.
      </p>
      <Recorder
        label="Capture screen"
        description="Works from any application."
        state={state.shortcuts.capture}
        onChange={(captureShortcut) => update({ captureShortcut })}
      />
      <Recorder
        label="Show or hide the assistant"
        description="Brings the floating window forward, or hides it."
        state={state.shortcuts.toggle}
        onChange={(toggleShortcut) => update({ toggleShortcut })}
      />
    </div>
  )
}
