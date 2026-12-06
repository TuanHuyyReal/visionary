import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/ipc'
import type { SelectionRect, SettingsState, WindowKind } from '@shared/types'
import { AppException } from '@shared/errors'
import { ShortcutService, type GlobalShortcutLike } from '../../electron/main/app/ShortcutService'
import { CaptureService, type CaptureDeps } from '../../electron/main/capture/CaptureService'
import type { CaptureFrame } from '../../electron/main/capture/types'
import { Logger } from '../../electron/main/logging/Logger'
import { SecureStorage, type Cipher } from '../../electron/main/security/SecureStorage'
import { ValidationService, type SenderInfo } from '../../electron/main/security/ValidationService'
import { SettingsController } from '../../electron/main/settings/SettingsController'
import { SettingsService } from '../../electron/main/settings/SettingsService'

const logger = new Logger(null, false)

class FakeShortcuts implements GlobalShortcutLike {
  registered = new Map<string, () => void>()
  takenByOthers = new Set<string>()
  register(accelerator: string, callback: () => void): boolean {
    if (this.takenByOthers.has(accelerator) || this.registered.has(accelerator)) return false
    this.registered.set(accelerator, callback)
    return true
  }
  unregister(accelerator: string): void {
    this.registered.delete(accelerator)
  }
}

describe('ShortcutService', () => {
  const setup = () => {
    const gs = new FakeShortcuts()
    const actions = { capture: vi.fn(), toggle: vi.fn() }
    const service = new ShortcutService(gs, actions, logger)
    return { gs, actions, service }
  }

  it('registers both shortcuts and runs the right action', () => {
    const { gs, actions, service } = setup()
    const status = service.registerAll({
      capture: 'Control+Shift+Space',
      toggle: 'Control+Alt+Space'
    })
    expect(status.capture.registered && status.toggle.registered).toBe(true)
    gs.registered.get('Control+Shift+Space')?.()
    gs.registered.get('Control+Alt+Space')?.()
    expect(actions.capture).toHaveBeenCalledTimes(1)
    expect(actions.toggle).toHaveBeenCalledTimes(1)
  })

  it('reports a startup conflict instead of throwing, and still registers the other shortcut', () => {
    const { gs, service } = setup()
    gs.takenByOthers.add('Control+Shift+Space')
    const status = service.registerAll({
      capture: 'Control+Shift+Space',
      toggle: 'Control+Alt+Space'
    })
    expect(status.capture).toMatchObject({ registered: false, accelerator: 'Control+Shift+Space' })
    expect(status.capture.error).toMatch(/already used by another application/)
    expect(status.toggle.registered).toBe(true)
  })

  it('swaps a shortcut: the new one is live and the old one is released', () => {
    const { gs, service } = setup()
    service.registerAll({ capture: 'Control+Shift+Space', toggle: 'Control+Alt+Space' })
    const status = service.apply({ capture: 'Control+Shift+K' })
    expect(status.capture).toEqual({ accelerator: 'Control+Shift+K', registered: true })
    expect([...gs.registered.keys()].sort()).toEqual(['Control+Alt+Space', 'Control+Shift+K'])
  })

  it('keeps the old shortcut working when the new one is taken', () => {
    const { gs, service } = setup()
    service.registerAll({ capture: 'Control+Shift+Space', toggle: 'Control+Alt+Space' })
    gs.takenByOthers.add('Control+Shift+K')
    expect(() => service.apply({ capture: 'Control+Shift+K' })).toThrowError(AppException)
    expect(gs.registered.has('Control+Shift+Space')).toBe(true)
    expect(service.status().capture.accelerator).toBe('Control+Shift+Space')
  })

  it('is all-or-nothing when changing both: nothing new stays registered after a failure', () => {
    const { gs, service } = setup()
    service.registerAll({ capture: 'Control+Shift+Space', toggle: 'Control+Alt+Space' })
    gs.takenByOthers.add('Control+Alt+H')
    expect(() => service.apply({ capture: 'Control+Shift+K', toggle: 'Control+Alt+H' })).toThrow()
    expect([...gs.registered.keys()].sort()).toEqual(['Control+Alt+Space', 'Control+Shift+Space'])
  })

  it('refuses two actions on one shortcut', () => {
    const { service } = setup()
    service.registerAll({ capture: 'Control+Shift+Space', toggle: 'Control+Alt+Space' })
    expect(() => service.apply({ capture: 'Control+Alt+Space' })).toThrowError(
      /different shortcuts/
    )
  })

  it('ignores an unchanged shortcut and unregisters everything on quit', () => {
    const { gs, service } = setup()
    service.registerAll({ capture: 'Control+Shift+Space', toggle: 'Control+Alt+Space' })
    service.apply({ capture: 'Control+Shift+Space' })
    expect(gs.registered.size).toBe(2)
    service.unregisterAll()
    expect(gs.registered.size).toBe(0)
  })
})

describe('SettingsController', () => {
  const fakeCipher: Cipher = {
    isAvailable: () => true,
    encrypt: async (p) => Buffer.from(p),
    decrypt: async (d) => d.toString()
  }
  let dir = ''
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

  function setup() {
    dir = mkdtempSync(join(tmpdir(), 'visionary-settings-'))
    const gs = new FakeShortcuts()
    const shortcuts = new ShortcutService(gs, { capture: () => {}, toggle: () => {} }, logger)
    shortcuts.registerAll({ capture: 'Control+Shift+Space', toggle: 'Control+Alt+Space' })
    const effects = { setTheme: vi.fn(), setLaunchAtLogin: vi.fn(), retentionChanged: vi.fn() }
    const published: SettingsState[] = []
    const testConnection = vi.fn().mockResolvedValue(undefined)
    const provider = (id: 'openai' | 'gemini') => ({
      id,
      analyze: vi.fn(),
      stream: vi.fn(),
      cancel: vi.fn(),
      testConnection
    })
    const settings = new SettingsService(join(dir, 'settings.json'))
    const secrets = new SecureStorage(join(dir, 'keys.json'), fakeCipher)
    const controller = new SettingsController({
      settings,
      secrets,
      shortcuts,
      providers: { openai: provider('openai'), gemini: provider('gemini') },
      effects,
      publish: (s) => published.push(s)
    })
    return { gs, controller, effects, published, testConnection, shortcuts, settings }
  }

  it('applies theme and login changes as side effects and publishes the new state', () => {
    const { controller, effects, published } = setup()
    const state = controller.update({ theme: 'light', launchAtLogin: true, retentionDays: 30 })
    expect(state.settings).toMatchObject({ theme: 'light', launchAtLogin: true, retentionDays: 30 })
    expect(effects.setTheme).toHaveBeenCalledWith('light')
    expect(effects.setLaunchAtLogin).toHaveBeenCalledWith(true)
    expect(effects.retentionChanged).toHaveBeenCalledWith(30)
    expect(published).toHaveLength(1)
  })

  it('does not save a shortcut that could not be registered', () => {
    const { controller, gs, settings } = setup()
    gs.takenByOthers.add('Control+Shift+K')
    expect(() => controller.update({ captureShortcut: 'Control+Shift+K' })).toThrowError(
      /already used/
    )
    expect(settings.get().captureShortcut).toBe('Control+Shift+Space')
    expect(controller.getState().shortcuts.capture.registered).toBe(true)
  })

  it('puts the shortcuts back if saving fails after they were changed', () => {
    const { controller, shortcuts, gs } = setup()
    expect(() =>
      controller.update({ captureShortcut: 'Control+Shift+K', openaiModel: 'not a valid model!' })
    ).toThrow()
    expect(shortcuts.status().capture.accelerator).toBe('Control+Shift+Space')
    expect(gs.registered.has('Control+Shift+Space')).toBe(true)
    expect(gs.registered.has('Control+Shift+K')).toBe(false)
  })

  it('only ever reports whether a key exists, never the key', async () => {
    const { controller } = setup()
    const state = await controller.saveKey('openai', 'sk-test-SECRET-1234567890')
    expect(state.providers).toEqual({ openai: true, gemini: false, secureStorageAvailable: true })
    expect(JSON.stringify(state)).not.toContain('SECRET')
    expect(controller.deleteKey('openai').providers.openai).toBe(false)
  })

  it('tests a saved key, and explains a missing or rejected one', async () => {
    const { controller, testConnection } = setup()
    await expect(controller.testKey('openai')).rejects.toMatchObject({
      code: 'PROVIDER_NOT_CONFIGURED'
    })
    await controller.saveKey('openai', 'sk-test-1234567890abc')
    await expect(controller.testKey('openai', 'my-model')).resolves.toEqual({ model: 'my-model' })
    expect(testConnection).toHaveBeenCalledWith('my-model')
    testConnection.mockRejectedValueOnce(
      Object.assign(new Error('Incorrect API key provided: sk-test-1234567890abc'), { status: 401 })
    )
    const error = await controller.testKey('openai').catch((e) => e)
    expect(error).toMatchObject({ code: 'INVALID_API_KEY' })
    expect(error.message).not.toContain('sk-test')
  })

  it('turning off screenshot history also turns off cloud sync', () => {
    const { controller } = setup()
    controller.update({ syncScreenshotsToCloud: true })
    expect(controller.getState().settings.syncScreenshotsToCloud).toBe(true)
    expect(
      controller.update({ saveScreenshotHistory: false }).settings.syncScreenshotsToCloud
    ).toBe(false)
  })
})

describe('CaptureService', () => {
  const frame = (width: number, height: number): CaptureFrame => ({
    png: Buffer.from('png'),
    overlayDataUrl: 'data:',
    width,
    height,
    display: {} as CaptureFrame['display']
  })

  function setup(
    options: {
      visible?: boolean
      selection?: SelectionRect | null
      grabError?: Error
      frameSize?: [number, number]
    } = {}
  ) {
    const calls: string[] = []
    const [fw, fh] = options.frameSize ?? [1920, 1080]
    const deps = {
      windows: {
        isFloatingVisible: () => options.visible ?? true,
        hideFloating: () => calls.push('hide'),
        showFloating: () => calls.push('show'),
        notify: vi.fn((n: { message: string }) => calls.push(`notify:${n.message}`)),
        send: vi.fn((_k: string, channel: string) => calls.push(`send:${channel}`))
      },
      grabber: {
        grabPrimary: vi.fn(async () => {
          calls.push('grab')
          if (options.grabError) throw options.grabError
          return frame(fw, fh)
        })
      },
      selection: {
        begin: vi.fn(async () => {
          calls.push('overlay')
          return options.selection === undefined
            ? ({
                x: 100,
                y: 50,
                width: 400,
                height: 300,
                overlayWidth: 1536,
                overlayHeight: 864
              } as SelectionRect)
            : options.selection
        })
      },
      processor: {
        cropAndOptimize: vi.fn(async () => {
          calls.push('crop')
          return {
            buffer: Buffer.from('jpg'),
            mimeType: 'image/jpeg' as const,
            width: 1,
            height: 1
          }
        })
      },
      attachments: {
        createFromCapture: vi.fn(async (sessionId: string) => {
          calls.push('store')
          return {
            id: 'att',
            sessionId,
            messageId: null,
            mimeType: 'image/jpeg',
            width: 1,
            height: 1,
            createdAt: 0,
            previewDataUrl: 'data:'
          }
        })
      },
      sessions: {
        createDraft: vi.fn(() => ({ id: 'draft-1' }) as never),
        exists: vi.fn(async (id: string) => id === 'known')
      },
      logger,
      delay: async () => void calls.push('wait')
    } satisfies CaptureDeps
    return { calls, deps, service: new CaptureService(deps) }
  }

  it('runs the whole workflow in order: hide, wait, grab, overlay, crop, store, show', async () => {
    const { calls, service, deps } = setup()
    await service.start()
    expect(calls).toEqual([
      'hide',
      'wait',
      'grab',
      'overlay',
      'crop',
      'store',
      'show',
      `send:${IPC.capture.attachment}`
    ])
    expect(deps.attachments.createFromCapture).toHaveBeenCalledWith('draft-1', expect.anything())
  })

  it('converts overlay pixels to bitmap pixels using the real bitmap size (125% scaling)', async () => {
    const { service, deps } = setup()
    await service.start() // 1920x1080 bitmap, 1536x864 overlay: ratio 1.25
    expect(deps.processor.cropAndOptimize).toHaveBeenCalledWith(expect.anything(), {
      x: 125,
      y: 63,
      width: 500,
      height: 375
    })
  })

  it('uses whatever bitmap size came back, even if it differs from the requested size', async () => {
    const { service, deps } = setup({ frameSize: [2560, 1440] })
    await service.start()
    const rect = (deps.processor.cropAndOptimize.mock.calls[0] as unknown[])[1] as { width: number }
    // Both edges are rounded in bitmap space, so the width is the difference of two rounded edges.
    const ratio = 2560 / 1536
    expect(rect.width).toBe(Math.round(500 * ratio) - Math.round(100 * ratio))
  })

  it('does not hide the assistant if it was not visible, and does not bring it back after Cancel', async () => {
    const { calls, service } = setup({ visible: false, selection: null })
    await service.start()
    expect(calls).toEqual(['wait', 'grab', 'overlay'])
  })

  it('brings the assistant back when the selection is cancelled', async () => {
    const { calls, service, deps } = setup({ visible: true, selection: null })
    await service.start()
    expect(calls).toEqual(['hide', 'wait', 'grab', 'overlay', 'show'])
    expect(deps.attachments.createFromCapture).not.toHaveBeenCalled()
  })

  it('reports a failed capture and shows the assistant', async () => {
    const { calls, service } = setup({
      grabError: new AppException('CAPTURE_EMPTY', 'The screen capture was empty. Try again.')
    })
    await service.start()
    expect(calls).toContain('notify:The screen capture was empty. Try again.')
    expect(calls.at(-2)).toBe('show')
  })

  it('rejects a selection that is too small', async () => {
    const { calls, service, deps } = setup({
      selection: { x: 10, y: 10, width: 3, height: 3, overlayWidth: 1536, overlayHeight: 864 }
    })
    await service.start()
    expect(calls.some((c) => c.startsWith('notify:The selected area is too small'))).toBe(true)
    expect(deps.processor.cropAndOptimize).not.toHaveBeenCalled()
  })

  it('attaches a recapture to an existing conversation, and refuses an unknown one', async () => {
    const known = setup()
    await known.service.start({ sessionId: 'known' })
    expect(known.deps.attachments.createFromCapture).toHaveBeenCalledWith(
      'known',
      expect.anything()
    )
    expect(known.deps.sessions.createDraft).not.toHaveBeenCalled()

    const unknown = setup()
    await unknown.service.start({ sessionId: 'nope' })
    expect(
      unknown.calls.some((c) => c.startsWith('notify:That conversation no longer exists'))
    ).toBe(true)
    expect(unknown.deps.grabber.grabPrimary).not.toHaveBeenCalled()
  })

  it('ignores a second start while one is in progress', async () => {
    const { service, deps } = setup()
    let release: (s: SelectionRect | null) => void = () => {}
    deps.selection.begin.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
    const first = service.start()
    await vi.waitFor(() => expect(deps.grabber.grabPrimary).toHaveBeenCalledTimes(1))
    await service.start()
    expect(deps.grabber.grabPrimary).toHaveBeenCalledTimes(1)
    release(null)
    await first
  })
})

describe('ValidationService', () => {
  const trusted = ['file:///app/out/renderer/']
  const sender = (over: Partial<SenderInfo> = {}): SenderInfo => ({
    webContentsId: 1,
    frameUrl: 'file:///app/out/renderer/index.html#/floating',
    isMainFrame: true,
    ...over
  })
  const kinds: Record<number, WindowKind> = { 1: 'floating', 2: 'capture', 3: 'settings' }
  const service = new ValidationService((id) => kinds[id] ?? null, trusted)

  it('accepts a known window of the right kind on a trusted page', () => {
    expect(service.assertSender(sender(), IPC.sessions.list)).toBe('floating')
    expect(service.assertSender(sender({ webContentsId: 2 }), IPC.overlay.submit)).toBe('capture')
  })

  it('rejects channels the window kind may not use', () => {
    expect(() => service.assertSender(sender(), IPC.overlay.submit)).toThrowError(/not allowed/)
    expect(() => service.assertSender(sender({ webContentsId: 2 }), IPC.ai.send)).toThrow()
    expect(() => service.assertSender(sender(), IPC.settings.saveKey)).toThrow()
  })

  it('rejects unknown windows, other origins, sub-frames and unknown channels', () => {
    expect(() => service.assertSender(sender({ webContentsId: 99 }), IPC.sessions.list)).toThrow()
    expect(() =>
      service.assertSender(
        sender({ frameUrl: 'https://evil.example/index.html' }),
        IPC.sessions.list
      )
    ).toThrow()
    expect(() => service.assertSender(sender({ frameUrl: null }), IPC.sessions.list)).toThrow()
    expect(() => service.assertSender(sender({ isMainFrame: false }), IPC.sessions.list)).toThrow()
    expect(() => service.assertSender(sender(), 'fs:read-anything')).toThrow()
  })

  it('validates payloads and reports the first problem in plain words', async () => {
    const { sendRequestSchema } = await import('@shared/validators')
    expect(() =>
      service.parse(sendRequestSchema, { sessionId: 'x', prompt: 'hi', mode: 'openai' })
    ).toThrowError(AppException)
    expect(() =>
      service.parse(sendRequestSchema, {
        sessionId: '0b6a2b0e-9a4f-4f4e-8f0b-0a8f3a4c5d6e',
        prompt: '   ',
        mode: 'openai'
      })
    ).toThrowError('Type a question first')
  })
})
