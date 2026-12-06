import { Check, Eye, EyeOff, KeyRound, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { MODEL_SUGGESTIONS, PROVIDER_LABELS } from '@shared/constants'
import type { Provider, SettingsState } from '@shared/types'
import {
  Button,
  ConfirmButton,
  IconButton,
  SettingRow,
  inputClass
} from '@/components/ui/primitives'
import { messageOf } from '@/lib/api'
import { cn } from '@/lib/format'
import { useSettingsStore } from '@/stores/settingsStore'

type Result = { kind: 'ok' | 'error'; text: string } | null

function ProviderCard({ provider, state }: { provider: Provider; state: SettingsState }) {
  const { saveKey, deleteKey, testKey, update } = useSettingsStore()
  const label = PROVIDER_LABELS[provider]
  const configured = state.providers[provider]
  const savedModel = provider === 'openai' ? state.settings.openaiModel : state.settings.geminiModel

  const [key, setKey] = useState('')
  const [reveal, setReveal] = useState(false)
  const [model, setModel] = useState(savedModel)
  const [busy, setBusy] = useState<'save' | 'test' | 'model' | null>(null)
  const [result, setResult] = useState<Result>(null)

  const run = async (kind: 'save' | 'test' | 'model', task: () => Promise<Result | void>) => {
    setBusy(kind)
    setResult(null)
    try {
      const outcome = await task()
      if (outcome) setResult(outcome)
    } catch (error) {
      setResult({ kind: 'error', text: messageOf(error) })
    } finally {
      setBusy(null)
    }
  }

  const saveModel = () =>
    run('model', async () => {
      if (model.trim() === savedModel) return
      await update(
        provider === 'openai' ? { openaiModel: model.trim() } : { geminiModel: model.trim() }
      )
      return { kind: 'ok', text: 'Model saved.' }
    })

  return (
    <section className="mb-6 rounded-xl border border-line bg-surface p-4">
      <header className="mb-1 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-[14px] font-semibold">
          <KeyRound className="size-4 text-dim" aria-hidden /> {label}
        </h3>
        <span
          className={cn('flex items-center gap-1.5 text-xs', configured ? 'text-ok' : 'text-faint')}
        >
          <span className={cn('size-1.5 rounded-full', configured ? 'bg-ok' : 'bg-faint')} />
          {configured ? 'Configured' : 'Not configured'}
        </span>
      </header>

      <SettingRow
        label="API key"
        description={
          configured
            ? 'A key is stored. Enter a new one to replace it.'
            : `Paste your ${label} API key.`
        }
        stacked
      >
        <div className="flex gap-2">
          <div className="relative flex-1">
            <input
              className={cn(inputClass, 'pr-9 font-mono')}
              type={reveal ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              placeholder={configured ? '••••••••••••••••' : 'Paste key'}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              aria-label={`${label} API key`}
            />
            <IconButton
              label={reveal ? 'Hide key' : 'Show key'}
              className="absolute right-0.5 top-0.5"
              onClick={() => setReveal((v) => !v)}
            >
              {reveal ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            </IconButton>
          </div>
          <Button
            variant="primary"
            disabled={key.trim().length < 8 || !state.providers.secureStorageAvailable}
            busy={busy === 'save'}
            onClick={() =>
              run('save', async () => {
                await saveKey(provider, key.trim())
                setKey('')
                setReveal(false)
                return { kind: 'ok', text: 'Key saved and encrypted.' }
              })
            }
          >
            {configured ? 'Update' : 'Save'}
          </Button>
        </div>
        {!state.providers.secureStorageAvailable && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-warn">
            <TriangleAlert className="size-3.5" aria-hidden /> This system cannot encrypt secrets,
            so keys cannot be saved.
          </p>
        )}
      </SettingRow>

      <SettingRow
        label="Model"
        description="Any vision-capable model ID your account can use. Model names change over time."
        stacked
      >
        <input
          className={cn(inputClass, 'font-mono')}
          list={`models-${provider}`}
          value={model}
          onChange={(e) => setModel(e.target.value)}
          onBlur={() => void saveModel()}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          aria-label={`${label} model ID`}
          spellCheck={false}
        />
        <datalist id={`models-${provider}`}>
          {MODEL_SUGGESTIONS[provider].map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </SettingRow>

      <div className="mt-3 flex items-center gap-2">
        <Button
          disabled={!configured}
          busy={busy === 'test'}
          onClick={() =>
            run('test', async () => {
              const { model: tested } = await testKey(provider, model.trim())
              return {
                kind: 'ok',
                text: `Connected. ${label} accepted the key and the model ${tested}.`
              }
            })
          }
        >
          Test connection
        </Button>
        {configured && (
          <ConfirmButton
            label="Delete key"
            confirmLabel="Click again to delete"
            onConfirm={() =>
              run('save', async () => {
                await deleteKey(provider)
                return { kind: 'ok', text: 'Key deleted.' }
              })
            }
          />
        )}
        {result && (
          <span
            role={result.kind === 'error' ? 'alert' : 'status'}
            className={cn(
              'flex min-w-0 items-center gap-1.5 text-xs',
              result.kind === 'ok' ? 'text-ok' : 'text-danger'
            )}
          >
            {result.kind === 'ok' ? (
              <Check className="size-3.5 shrink-0" aria-hidden />
            ) : (
              <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
            )}
            <span className="selectable">{result.text}</span>
          </span>
        )}
      </div>
    </section>
  )
}

export function ProvidersSection({ state }: { state: SettingsState }) {
  return (
    <div>
      <p className="mb-4 text-dim">
        Keys are encrypted on this device with Windows data protection and are used only by
        Visionary&apos;s background process. They are never shown again, never stored in your
        account, and never sent anywhere except to the provider.
      </p>
      <ProviderCard provider="openai" state={state} />
      <ProviderCard provider="gemini" state={state} />
    </div>
  )
}
