import { AppException } from '@shared/errors'
import { DEFAULT_MODELS } from '@shared/constants'
import type { AppSettings, Provider, SettingsState } from '@shared/types'
import type { AIProvider } from '../ai/types'
import { normalizeProviderError } from '../ai/AIErrorHandler'
import type { ShortcutService } from '../app/ShortcutService'
import type { SecureStorage } from '../security/SecureStorage'
import type { SettingsService } from './SettingsService'

export interface SettingsEffects {
  setTheme(theme: AppSettings['theme']): void
  setLaunchAtLogin(enabled: boolean): void
  /** Called after the retention window changed, so older conversations can be removed. */
  retentionChanged(days: number): void
}

export interface SettingsControllerDeps {
  settings: SettingsService
  secrets: SecureStorage
  shortcuts: ShortcutService
  providers: Record<Provider, AIProvider>
  effects: SettingsEffects
  /** Pushes the new state to every open window. */
  publish: (state: SettingsState) => void
}

/**
 * Everything the settings screens can do. Settings that touch the system (shortcuts, login item,
 * theme) are applied first and only saved if they took effect.
 */
export class SettingsController {
  constructor(private readonly deps: SettingsControllerDeps) {}

  getState(): SettingsState {
    return {
      settings: this.deps.settings.get(),
      providers: {
        openai: this.deps.secrets.has('openai'),
        gemini: this.deps.secrets.has('gemini'),
        secureStorageAvailable: this.deps.secrets.isAvailable()
      },
      shortcuts: this.deps.shortcuts.status()
    }
  }

  update(patch: unknown): SettingsState {
    const before = this.deps.settings.get()
    const shortcutPatch = pickShortcuts(patch)
    // Throws SHORTCUT_CONFLICT and leaves the previous shortcuts active when the new ones fail.
    if (shortcutPatch) this.deps.shortcuts.apply(shortcutPatch)

    let after: AppSettings
    try {
      after = this.deps.settings.update(patch)
    } catch (error) {
      // Saving failed after shortcuts changed: put them back so state and file agree.
      if (shortcutPatch)
        this.deps.shortcuts.apply({
          capture: before.captureShortcut,
          toggle: before.toggleShortcut
        })
      throw error
    }

    if (after.theme !== before.theme) this.deps.effects.setTheme(after.theme)
    if (after.launchAtLogin !== before.launchAtLogin)
      this.deps.effects.setLaunchAtLogin(after.launchAtLogin)
    if (after.retentionDays !== before.retentionDays)
      this.deps.effects.retentionChanged(after.retentionDays)
    return this.publish()
  }

  async saveKey(provider: Provider, apiKey: string): Promise<SettingsState> {
    await this.deps.secrets.set(provider, apiKey)
    return this.publish()
  }

  deleteKey(provider: Provider): SettingsState {
    this.deps.secrets.delete(provider)
    return this.publish()
  }

  /** Checks the stored key and model with the provider. Never reveals the key. */
  async testKey(provider: Provider, model?: string): Promise<{ model: string }> {
    if (!this.deps.secrets.has(provider)) {
      throw new AppException('PROVIDER_NOT_CONFIGURED', 'Save an API key first.', { provider })
    }
    const settings = this.deps.settings.get()
    const chosen =
      model ??
      (provider === 'openai' ? settings.openaiModel : settings.geminiModel) ??
      DEFAULT_MODELS[provider]
    try {
      await this.deps.providers[provider].testConnection(chosen)
    } catch (error) {
      const normalized = normalizeProviderError(provider, error)
      throw new AppException(normalized.code, normalized.message, {
        provider,
        retryable: normalized.retryable ?? false
      })
    }
    return { model: chosen }
  }

  /** Applies persisted settings at startup (theme, login item). Shortcuts are registered separately. */
  applyStartupEffects(): void {
    const settings = this.deps.settings.get()
    this.deps.effects.setTheme(settings.theme)
  }

  private publish(): SettingsState {
    const state = this.getState()
    this.deps.publish(state)
    return state
  }
}

function pickShortcuts(patch: unknown): { capture?: string; toggle?: string } | null {
  if (typeof patch !== 'object' || patch === null) return null
  const p = patch as Partial<AppSettings>
  const out: { capture?: string; toggle?: string } = {}
  if (typeof p.captureShortcut === 'string') out.capture = p.captureShortcut
  if (typeof p.toggleShortcut === 'string') out.toggle = p.toggleShortcut
  return Object.keys(out).length ? out : null
}
