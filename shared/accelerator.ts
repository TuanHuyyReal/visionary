const MODIFIERS = new Set([
  'Control',
  'Ctrl',
  'Alt',
  'Option',
  'AltGr',
  'Shift',
  'Super',
  'Meta',
  'Command',
  'Cmd',
  'CommandOrControl',
  'CmdOrCtrl'
])

const NAMED_KEYS = new Set([
  'Space',
  'Tab',
  'Capslock',
  'Numlock',
  'Scrolllock',
  'Backspace',
  'Delete',
  'Insert',
  'Return',
  'Enter',
  'Up',
  'Down',
  'Left',
  'Right',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Escape',
  'Esc',
  'PrintScreen'
])

/** Checks that a string is a plausible Electron accelerator with at least one modifier. */
export function isValidAccelerator(value: string): boolean {
  if (value.length === 0 || value.length > 60) return false
  const parts = value.split('+')
  if (parts.length < 2 || parts.some((p) => p.length === 0)) return false
  const key = parts[parts.length - 1] as string
  const mods = parts.slice(0, -1)
  if (!mods.every((m) => MODIFIERS.has(m))) return false
  if (new Set(mods).size !== mods.length) return false
  if (MODIFIERS.has(key)) return false
  return (
    /^[A-Z0-9]$/.test(key) ||
    /^F([1-9]|1[0-9]|2[0-4])$/.test(key) ||
    NAMED_KEYS.has(key) ||
    /^num[0-9]$/.test(key)
  )
}

/** Builds an accelerator from a keyboard event. Returns null until a non-modifier key is pressed. */
export function acceleratorFromEvent(event: {
  key: string
  code: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}): string | null {
  const key = keyName(event)
  if (!key) return null
  const mods: string[] = []
  if (event.ctrlKey) mods.push('Control')
  if (event.altKey) mods.push('Alt')
  if (event.shiftKey) mods.push('Shift')
  if (event.metaKey) mods.push('Super')
  if (mods.length === 0) return null
  return [...mods, key].join('+')
}

function keyName(event: { key: string; code: string }): string | null {
  const { key, code } = event
  if (['Control', 'Alt', 'Shift', 'Meta', 'AltGraph'].includes(key)) return null
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  if (/^F\d{1,2}$/.test(code)) return code
  const map: Record<string, string> = {
    Space: 'Space',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Enter: 'Enter',
    Tab: 'Tab',
    Backspace: 'Backspace',
    Delete: 'Delete',
    Insert: 'Insert',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    PrintScreen: 'PrintScreen'
  }
  return map[code] ?? null
}

/** Human readable form for the UI, for example "Ctrl + Shift + Space". */
export function formatAccelerator(accelerator: string): string {
  return accelerator
    .split('+')
    .map((p) => (p === 'Control' ? 'Ctrl' : p === 'Super' ? 'Win' : p))
    .join(' + ')
}
