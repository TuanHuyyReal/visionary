import { useState } from 'react'
import type { AppSettings, ProviderMode, ThemePreference } from '@shared/types'
import { PROVIDER_LABELS } from '@shared/constants'
import { SettingRow, Segmented, Toggle } from '@/components/ui/primitives'
import { messageOf } from '@/lib/api'
import { useSettingsStore } from '@/stores/settingsStore'

const THEMES: Array<{ value: ThemePreference; label: string }> = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'system', label: 'System' }
]
const MODES: Array<{ value: ProviderMode; label: string }> = [
  { value: 'openai', label: PROVIDER_LABELS.openai },
  { value: 'gemini', label: PROVIDER_LABELS.gemini },
  { value: 'compare', label: 'Compare' }
]

export function GeneralSection({ settings }: { settings: AppSettings }) {
  const update = useSettingsStore((s) => s.update)
  const [error, setError] = useState<string | null>(null)

  const change = async (patch: Partial<AppSettings>) => {
    setError(null)
    try {
      await update(patch)
    } catch (e) {
      setError(messageOf(e))
    }
  }

  return (
    <div>
      <SettingRow label="Theme" description="System follows your Windows light or dark setting.">
        <Segmented
          label="Theme"
          value={settings.theme}
          options={THEMES}
          onChange={(theme) => void change({ theme })}
        />
      </SettingRow>
      <SettingRow
        label="Default provider"
        description="Which provider new questions go to. You can still switch in the assistant."
      >
        <Segmented
          label="Default provider"
          value={settings.defaultMode}
          options={MODES}
          onChange={(defaultMode) => void change({ defaultMode })}
        />
      </SettingRow>
      <SettingRow
        label="Start with Windows"
        description="Open Visionary in the system tray when you sign in to Windows."
      >
        <Toggle
          label="Start with Windows"
          checked={settings.launchAtLogin}
          onChange={(launchAtLogin) => void change({ launchAtLogin })}
        />
      </SettingRow>
      <SettingRow
        label="Keep screenshot history on this device"
        description="Sent screenshots stay visible in past conversations. When this is off, screenshots are deleted when Visionary closes."
      >
        <Toggle
          label="Keep screenshot history on this device"
          checked={settings.saveScreenshotHistory}
          onChange={(saveScreenshotHistory) => void change({ saveScreenshotHistory })}
        />
      </SettingRow>
      <SettingRow
        label="Sync screenshots to your account"
        description="Upload screenshots you send to your private storage so your other devices can show them. Screenshots you never send are not uploaded."
      >
        <Toggle
          label="Sync screenshots to your account"
          checked={settings.syncScreenshotsToCloud}
          disabled={!settings.saveScreenshotHistory}
          onChange={(syncScreenshotsToCloud) => void change({ syncScreenshotsToCloud })}
        />
      </SettingRow>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
