import { describe, expect, it } from 'vitest'
import { acceleratorFromEvent, formatAccelerator, isValidAccelerator } from '@shared/accelerator'

const ev = (over: Partial<Parameters<typeof acceleratorFromEvent>[0]>) => ({
  key: 'a',
  code: 'KeyA',
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...over
})

describe('isValidAccelerator', () => {
  it.each([
    'Control+Shift+Space',
    'Alt+F4',
    'CommandOrControl+Shift+A',
    'Control+Alt+9',
    'Control+Shift+Up'
  ])('accepts %s', (value) => expect(isValidAccelerator(value)).toBe(true))

  it.each([
    '',
    'Space',
    'A',
    'Control+',
    'Control+Control+A',
    'Shift+Alt',
    'Control+Banana',
    '+A',
    'Control+Shift+Space+A'
  ])('rejects %j', (value) => expect(isValidAccelerator(value)).toBe(false))
})

describe('acceleratorFromEvent', () => {
  it('builds an accelerator from modifiers and a letter', () => {
    expect(
      acceleratorFromEvent(ev({ ctrlKey: true, shiftKey: true, code: 'KeyK', key: 'K' }))
    ).toBe('Control+Shift+K')
  })
  it('handles space, digits and function keys', () => {
    expect(acceleratorFromEvent(ev({ ctrlKey: true, altKey: true, code: 'Space', key: ' ' }))).toBe(
      'Control+Alt+Space'
    )
    expect(acceleratorFromEvent(ev({ ctrlKey: true, code: 'Digit5', key: '5' }))).toBe('Control+5')
    expect(acceleratorFromEvent(ev({ altKey: true, code: 'F9', key: 'F9' }))).toBe('Alt+F9')
  })
  it('waits for a non-modifier key and requires a modifier', () => {
    expect(
      acceleratorFromEvent(ev({ ctrlKey: true, key: 'Control', code: 'ControlLeft' }))
    ).toBeNull()
    expect(acceleratorFromEvent(ev({ code: 'KeyA' }))).toBeNull()
  })
  it('produces strings that validate', () => {
    const value = acceleratorFromEvent(
      ev({ ctrlKey: true, shiftKey: true, code: 'Space', key: ' ' })
    )
    expect(value && isValidAccelerator(value)).toBe(true)
  })
})

describe('formatAccelerator', () => {
  it('uses familiar Windows names', () => {
    expect(formatAccelerator('Control+Shift+Space')).toBe('Ctrl + Shift + Space')
    expect(formatAccelerator('Super+A')).toBe('Win + A')
  })
})
