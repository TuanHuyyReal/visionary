// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppSettings, ProviderStatus } from '@shared/types'
import { Composer } from '@/components/chat/Composer'
import { MarkdownRenderer } from '@/components/markdown/MarkdownRenderer'
import { ConfirmButton } from '@/components/ui/primitives'
import { api, AppErrorException } from '@/lib/api'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const settings: AppSettings = {
  theme: 'dark',
  defaultMode: 'openai',
  openaiModel: 'gpt-5.5',
  geminiModel: 'gemini-3.7-flash',
  captureShortcut: 'Control+Shift+Space',
  toggleShortcut: 'Control+Alt+Space',
  launchAtLogin: false,
  saveScreenshotHistory: true,
  syncScreenshotsToCloud: false,
  retentionDays: 0
}
const both: ProviderStatus = { openai: true, gemini: true, secureStorageAvailable: true }

function composer(over: Partial<React.ComponentProps<typeof Composer>> = {}) {
  const props: React.ComponentProps<typeof Composer> = {
    mode: 'openai',
    onModeChange: vi.fn(),
    status: both,
    settings,
    hasScreenshot: true,
    streaming: false,
    sending: false,
    focusSignal: 0,
    onSend: vi.fn().mockResolvedValue(true),
    onStop: vi.fn(),
    onOpenSettings: vi.fn(),
    ...over
  }
  render(<Composer {...props} />)
  return props
}

describe('Composer', () => {
  it('sends on Enter, clears the box, and does not send on Shift+Enter', async () => {
    const user = userEvent.setup()
    const props = composer()
    const box = screen.getByLabelText('Your question')
    await user.type(box, 'first line{Shift>}{Enter}{/Shift}second')
    expect(props.onSend).not.toHaveBeenCalled()
    await user.keyboard('{Enter}')
    expect(props.onSend).toHaveBeenCalledWith('first line\nsecond')
    await waitFor(() => expect(box).toHaveValue(''))
  })

  it('keeps the text when sending fails', async () => {
    const user = userEvent.setup()
    composer({ onSend: vi.fn().mockResolvedValue(false) })
    const box = screen.getByLabelText('Your question')
    await user.type(box, 'keep me{Enter}')
    await waitFor(() => expect(box).toHaveValue('keep me'))
  })

  it('does not send an empty question', async () => {
    const user = userEvent.setup()
    const props = composer()
    await user.type(screen.getByLabelText('Your question'), '   {Enter}')
    expect(props.onSend).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  })

  it('says exactly where the screenshot will be sent before submission', () => {
    composer({ mode: 'openai' })
    expect(screen.getByTestId('send-disclosure')).toHaveTextContent(
      'upload the screenshot and your question to OpenAI (gpt-5.5)'
    )
    cleanup()
    composer({ mode: 'compare' })
    expect(screen.getByTestId('send-disclosure')).toHaveTextContent(
      'OpenAI (gpt-5.5) and Gemini (gemini-3.7-flash)'
    )
  })

  it('shows no upload notice when there is no screenshot', () => {
    composer({ hasScreenshot: false })
    expect(screen.queryByTestId('send-disclosure')).not.toBeInTheDocument()
  })

  it('blocks sending and points to Settings when the chosen provider has no key', async () => {
    const user = userEvent.setup()
    const props = composer({
      status: { openai: true, gemini: false, secureStorageAvailable: true },
      mode: 'gemini'
    })
    await user.type(screen.getByLabelText('Your question'), 'hello{Enter}')
    expect(props.onSend).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent('Add your Gemini API key')
    await user.click(screen.getByRole('button', { name: 'Open settings' }))
    expect(props.onOpenSettings).toHaveBeenCalled()
  })

  it('Compare needs both keys', () => {
    composer({
      mode: 'compare',
      status: { openai: true, gemini: false, secureStorageAvailable: true }
    })
    expect(screen.getByRole('status')).toHaveTextContent('Gemini')
  })

  it('offers Stop instead of Send while an answer streams', async () => {
    const user = userEvent.setup()
    const props = composer({ streaming: true })
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    expect(props.onStop).toHaveBeenCalled()
  })

  it('switches provider with the segmented control', async () => {
    const user = userEvent.setup()
    const props = composer()
    await user.click(screen.getByRole('radio', { name: /Compare/ }))
    expect(props.onModeChange).toHaveBeenCalledWith('compare')
  })
})

describe('MarkdownRenderer', () => {
  it('renders code in a block with its language and a copy button that copies the code', async () => {
    const user = userEvent.setup() // installs a working clipboard we can read back
    render(<MarkdownRenderer text={'Here:\n\n```ts\nconst a = 1\nconst b = "x"\n```\n'} />)
    expect(screen.getByText('ts')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Copy code' }))
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
    expect(await navigator.clipboard.readText()).toBe('const a = 1\nconst b = "x"')
  })

  it('highlights known languages', () => {
    const { container } = render(<MarkdownRenderer text={'```js\nconst a = 1\n```'} />)
    expect(container.querySelector('.hljs-keyword')).not.toBeNull()
  })

  it('renders GitHub-flavoured tables and lists', () => {
    render(<MarkdownRenderer text={'| a | b |\n|---|---|\n| 1 | 2 |\n\n- one\n- two'} />)
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('never renders raw HTML from a model answer', () => {
    const { container } = render(
      <MarkdownRenderer
        text={
          'hello <script>window.__pwned = 1</script><img src=x onerror="window.__pwned=1"> world'
        }
      />
    )
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
  })

  it('opens links outside the app window', () => {
    render(<MarkdownRenderer text="[docs](https://example.com)" />)
    const link = screen.getByRole('link', { name: 'docs' })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })
})

describe('ConfirmButton', () => {
  it('needs two clicks for a destructive action', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    render(<ConfirmButton label="Clear history" onConfirm={onConfirm} />)
    await user.click(screen.getByRole('button', { name: 'Clear history' }))
    expect(onConfirm).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Click again to confirm' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('disarms itself after a few seconds', () => {
    vi.useFakeTimers()
    try {
      render(<ConfirmButton label="Delete" onConfirm={vi.fn()} />)
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
      expect(screen.getByRole('button', { name: 'Click again to confirm' })).toBeInTheDocument()
      act(() => void vi.advanceTimersByTime(4000))
      expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('api wrapper', () => {
  it('returns data on success and throws a typed error on failure', async () => {
    vi.stubGlobal('visionary', {
      sessions: {
        list: async () => ({ ok: true, data: [{ id: 'x' }] }),
        remove: async () => ({
          ok: false,
          error: { code: 'SESSION_NOT_FOUND', message: 'Gone', retryable: false }
        })
      },
      auth: { onChanged: (cb: () => void) => () => cb }
    })
    window.visionary = (globalThis as unknown as { visionary: Window['visionary'] }).visionary
    expect(await api.sessions.list()).toEqual([{ id: 'x' }])
    const error = await api.sessions.remove('x').catch((e) => e)
    expect(error).toBeInstanceOf(AppErrorException)
    expect(error).toMatchObject({ code: 'SESSION_NOT_FOUND', message: 'Gone' })
  })

  it('passes event subscriptions straight through', () => {
    const off = vi.fn()
    window.visionary = { auth: { onChanged: () => off } } as unknown as Window['visionary']
    expect(api.auth.onChanged(() => {})).toBe(off)
  })
})
