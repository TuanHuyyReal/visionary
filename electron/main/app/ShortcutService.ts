import { AppException } from '@shared/errors'
import type { ShortcutState, ShortcutStatus } from '@shared/types'
import type { Logger } from '../logging/Logger'

export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean
  unregister(accelerator: string): void
}

export type ShortcutAction = 'capture' | 'toggle'
type Accelerators = Record<ShortcutAction, string>

const CONFLICT =
  'That shortcut is already used by another application, or Windows does not allow it. Choose a different one.'

/**
 * Registers the global shortcuts and changes them safely: a new shortcut is registered before the
 * old one is released, so a conflict never leaves the user without a working shortcut.
 */
export class ShortcutService {
  private state: Record<ShortcutAction, ShortcutState> = {
    capture: { accelerator: '', registered: false },
    toggle: { accelerator: '', registered: false }
  }

  constructor(
    private readonly shortcuts: GlobalShortcutLike,
    private readonly actions: Record<ShortcutAction, () => void>,
    private readonly logger: Logger
  ) {}

  /** Startup registration. Failures are recorded (and shown to the user), not thrown. */
  registerAll(accelerators: Accelerators): ShortcutStatus {
    for (const action of ['capture', 'toggle'] as const) {
      const accelerator = accelerators[action]
      const ok = this.tryRegister(accelerator, action)
      this.state[action] = ok
        ? { accelerator, registered: true }
        : { accelerator, registered: false, error: CONFLICT }
      if (!ok) this.logger.warn(`Could not register the ${action} shortcut ${accelerator}`)
    }
    return this.status()
  }

  /** Changes shortcuts all-or-nothing. Throws SHORTCUT_CONFLICT and keeps the old ones on failure. */
  apply(next: Partial<Accelerators>): ShortcutStatus {
    const changes = (['capture', 'toggle'] as const).filter(
      (action) => next[action] !== undefined && next[action] !== this.state[action].accelerator
    )
    if (changes.length === 0) return this.status()

    const final: Accelerators = {
      capture: next.capture ?? this.state.capture.accelerator,
      toggle: next.toggle ?? this.state.toggle.accelerator
    }
    if (final.capture === final.toggle) {
      throw new AppException('SHORTCUT_CONFLICT', 'Capture and show/hide need different shortcuts.')
    }

    const registered: Array<{ action: ShortcutAction; accelerator: string }> = []
    for (const action of changes) {
      const accelerator = final[action]
      if (!this.tryRegister(accelerator, action)) {
        for (const done of registered) this.shortcuts.unregister(done.accelerator)
        throw new AppException('SHORTCUT_CONFLICT', CONFLICT)
      }
      registered.push({ action, accelerator })
    }

    for (const { action, accelerator } of registered) {
      const old = this.state[action]
      if (old.registered) this.shortcuts.unregister(old.accelerator)
      this.state[action] = { accelerator, registered: true }
    }
    return this.status()
  }

  status(): ShortcutStatus {
    return { capture: { ...this.state.capture }, toggle: { ...this.state.toggle } }
  }

  unregisterAll(): void {
    for (const action of ['capture', 'toggle'] as const) {
      const { accelerator, registered } = this.state[action]
      if (registered) this.shortcuts.unregister(accelerator)
      this.state[action] = { accelerator, registered: false }
    }
  }

  private tryRegister(accelerator: string, action: ShortcutAction): boolean {
    try {
      return this.shortcuts.register(accelerator, () => this.actions[action]())
    } catch (error) {
      this.logger.warn(`Registering ${accelerator} threw`, error)
      return false
    }
  }
}
