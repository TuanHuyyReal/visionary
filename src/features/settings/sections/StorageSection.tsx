import { Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { RETENTION_OPTIONS } from '@shared/constants'
import type { AppSettings, StorageStats } from '@shared/types'
import { ConfirmButton, SettingRow, Spinner, inputClass } from '@/components/ui/primitives'
import { api, messageOf } from '@/lib/api'
import { formatBytes } from '@/lib/format'
import { useSettingsStore } from '@/stores/settingsStore'

export function StorageSection({ settings }: { settings: AppSettings }) {
  const update = useSettingsStore((s) => s.update)
  const [stats, setStats] = useState<StorageStats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'screenshots' | 'history' | null>(null)

  const load = useCallback(async () => {
    try {
      setStats(await api.storage.getStats())
      setError(null)
    } catch (e) {
      setError(messageOf(e))
    }
  }, [])

  // Initial load. State is only set from the promise callbacks, never synchronously in the effect.
  useEffect(() => {
    let alive = true
    api.storage.getStats().then(
      (loaded) => alive && setStats(loaded),
      (e) => alive && setError(messageOf(e))
    )
    return () => {
      alive = false
    }
  }, [])

  const run = async (kind: 'screenshots' | 'history', task: () => Promise<StorageStats>) => {
    setBusy(kind)
    try {
      setStats(await task())
      setError(null)
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <SettingRow
        label="In your account"
        description="Conversations and screenshots stored in your private account."
      >
        {stats ? (
          <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-0.5 text-right text-xs">
            <dt className="text-dim">Conversations</dt>
            <dd className="font-mono">{stats.sessions}</dd>
            <dt className="text-dim">Screenshots</dt>
            <dd className="font-mono">{stats.screenshots}</dd>
            <dt className="text-dim">Synced to your account</dt>
            <dd className="font-mono">{stats.syncedScreenshots}</dd>
            <dt className="text-dim">On this device</dt>
            <dd className="font-mono">{formatBytes(stats.localScreenshotBytes)}</dd>
          </dl>
        ) : (
          <Spinner />
        )}
      </SettingRow>

      <SettingRow
        label="Delete conversations older than"
        description="Applies to your whole account, on every device. Checked when Visionary starts and when you change it."
      >
        <select
          className={`${inputClass} w-32`}
          value={settings.retentionDays}
          aria-label="Retention"
          onChange={(e) =>
            void update({ retentionDays: Number(e.target.value) })
              .then(load)
              .catch((err) => setError(messageOf(err)))
          }
        >
          {RETENTION_OPTIONS.map((days) => (
            <option key={days} value={days}>
              {days === 0 ? 'Never' : `${days} days`}
            </option>
          ))}
        </select>
      </SettingRow>

      <SettingRow
        label="Delete all screenshots"
        description="Removes every screenshot from this device and from your account. Conversation text stays."
      >
        <ConfirmButton
          label="Delete screenshots"
          icon={<Trash2 className="size-3.5" aria-hidden />}
          busy={busy === 'screenshots'}
          onConfirm={() => run('screenshots', () => api.storage.deleteScreenshots())}
        />
      </SettingRow>

      <SettingRow
        label="Clear history"
        description="Permanently deletes every conversation and screenshot in your account."
      >
        <ConfirmButton
          label="Clear history"
          icon={<Trash2 className="size-3.5" aria-hidden />}
          busy={busy === 'history'}
          onConfirm={() => run('history', () => api.storage.clearHistory())}
        />
      </SettingRow>

      {stats && (
        <p className="mt-3 break-all text-xs text-faint">
          Screenshots on this device: <span className="font-mono">{stats.screenshotsPath}</span>
        </p>
      )}
      {error && (
        <p role="alert" className="selectable mt-3 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
