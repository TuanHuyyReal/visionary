import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { AppSettings } from '@shared/types'
import {
  DEFAULT_CAPTURE_SHORTCUT,
  DEFAULT_MODELS,
  DEFAULT_TOGGLE_SHORTCUT
} from '@shared/constants'
import { settingsPatchSchema, settingsSchema } from '@shared/validators'

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  defaultMode: 'openai',
  openaiModel: DEFAULT_MODELS.openai,
  geminiModel: DEFAULT_MODELS.gemini,
  captureShortcut: DEFAULT_CAPTURE_SHORTCUT,
  toggleShortcut: DEFAULT_TOGGLE_SHORTCUT,
  launchAtLogin: false,
  saveScreenshotHistory: true,
  syncScreenshotsToCloud: false,
  retentionDays: 0
}

type Listener = (settings: AppSettings) => void

/** Screenshots can only be synced when they are being kept at all. */
function normalize(settings: AppSettings): AppSettings {
  return settings.saveScreenshotHistory ? settings : { ...settings, syncScreenshotsToCloud: false }
}

/** Non-secret settings, persisted as JSON. API keys live in SecureStorage, never here. */
export class SettingsService {
  private current: AppSettings
  private readonly listeners = new Set<Listener>()

  constructor(private readonly file: string) {
    this.current = this.load()
  }

  get(): AppSettings {
    return { ...this.current }
  }

  /** Applies a validated partial update and persists it. Throws a ZodError on invalid input. */
  update(patch: unknown): AppSettings {
    const validPatch = settingsPatchSchema.parse(patch)
    const next = normalize(settingsSchema.parse({ ...this.current, ...validPatch }))
    this.current = next
    this.save()
    for (const listener of this.listeners) listener(this.get())
    return this.get()
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private load(): AppSettings {
    if (!existsSync(this.file)) return { ...DEFAULT_SETTINGS }
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, unknown>
      // Field by field, so one invalid value does not discard the rest of the file.
      const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS }
      for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (!(key in raw)) continue
        const candidate = { ...merged, [key]: raw[key] }
        if (settingsSchema.safeParse(candidate).success) merged[key] = raw[key]
      }
      return normalize(settingsSchema.parse(merged))
    } catch {
      return { ...DEFAULT_SETTINGS }
    }
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.current, null, 2), 'utf8')
    renameSync(tmp, this.file)
  }
}
