import { describe, expect, it } from 'vitest'
import {
  cancelRequestSchema,
  saveKeySchema,
  selectionSchema,
  sendRequestSchema,
  settingsPatchSchema
} from '@shared/validators'

const id = '0b6a2b0e-9a4f-4f4e-8f0b-0a8f3a4c5d6e'

describe('IPC validators', () => {
  it('accepts a valid send request and trims the prompt', () => {
    const parsed = sendRequestSchema.parse({
      sessionId: id,
      prompt: '  what is this?  ',
      mode: 'compare'
    })
    expect(parsed.prompt).toBe('what is this?')
  })

  it('rejects empty prompts, oversized prompts, bad IDs and unknown modes', () => {
    expect(
      sendRequestSchema.safeParse({ sessionId: id, prompt: '   ', mode: 'openai' }).success
    ).toBe(false)
    expect(
      sendRequestSchema.safeParse({ sessionId: id, prompt: 'x'.repeat(20_001), mode: 'openai' })
        .success
    ).toBe(false)
    expect(
      sendRequestSchema.safeParse({ sessionId: '../../etc/passwd', prompt: 'hi', mode: 'openai' })
        .success
    ).toBe(false)
    expect(
      sendRequestSchema.safeParse({ sessionId: id, prompt: 'hi', mode: 'claude' }).success
    ).toBe(false)
  })

  it('does not accept file paths in place of attachment IDs', () => {
    const bad = sendRequestSchema.safeParse({
      sessionId: id,
      prompt: 'hi',
      mode: 'openai',
      attachmentId: 'C:\\secret.png'
    })
    expect(bad.success).toBe(false)
  })

  it('requires requestId or sessionId to cancel', () => {
    expect(cancelRequestSchema.safeParse({}).success).toBe(false)
    expect(cancelRequestSchema.safeParse({ sessionId: id }).success).toBe(true)
  })

  it('validates selection geometry', () => {
    const ok = { x: 1, y: 2, width: 3, height: 4, overlayWidth: 1920, overlayHeight: 1080 }
    expect(selectionSchema.safeParse(ok).success).toBe(true)
    expect(selectionSchema.safeParse({ ...ok, overlayWidth: 0 }).success).toBe(false)
    expect(selectionSchema.safeParse({ ...ok, x: Number.POSITIVE_INFINITY }).success).toBe(false)
  })

  it('rejects API keys with whitespace and accepts normal ones', () => {
    expect(
      saveKeySchema.safeParse({ provider: 'openai', apiKey: 'sk-test with space' }).success
    ).toBe(false)
    expect(
      saveKeySchema.safeParse({ provider: 'openai', apiKey: 'sk-test_1234567890' }).success
    ).toBe(true)
  })

  it('rejects unknown settings keys and invalid shortcuts', () => {
    expect(settingsPatchSchema.safeParse({ apiKey: 'nope' }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ captureShortcut: 'Space' }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ openaiModel: 'gpt 5; drop table' }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ theme: 'light', retentionDays: 30 }).success).toBe(true)
  })
})
