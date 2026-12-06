import { History, Minus, Plus, Settings, X } from 'lucide-react'
import { PROVIDER_LABELS } from '@shared/constants'
import type { AppSettings, ProviderMode } from '@shared/types'
import { IconButton, LogoMark } from '@/components/ui/primitives'
import { api } from '@/lib/api'
import { useAssistantStore } from '@/stores/assistantStore'
import { useConversationStore } from '@/stores/conversationStore'

function modeLabel(mode: ProviderMode, settings: AppSettings | null): string {
  if (mode === 'compare') return 'Compare'
  const model = mode === 'openai' ? settings?.openaiModel : settings?.geminiModel
  return model ? `${PROVIDER_LABELS[mode]} · ${model}` : PROVIDER_LABELS[mode]
}

interface Props {
  settings: AppSettings | null
  signedIn: boolean
}

/** Custom title bar: drag handle, current provider, and the window controls. */
export function TitleBar({ settings, signedIn }: Props) {
  const mode = useAssistantStore((s) => s.mode)
  const view = useAssistantStore((s) => s.view)
  const setView = useAssistantStore((s) => s.setView)
  const newConversation = useConversationStore((s) => s.newConversation)

  return (
    <header className="drag flex h-10 shrink-0 items-center gap-2 border-b border-line pl-3 pr-1.5">
      <LogoMark className="size-4 shrink-0 text-accent" />
      <span className="font-semibold tracking-tight">Visionary</span>
      {signedIn && (
        <span
          className="ml-1 min-w-0 truncate rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] text-dim"
          title="Where your next question will go"
        >
          {modeLabel(mode, settings)}
        </span>
      )}
      <span className="flex-1" />
      {signedIn && (
        <>
          <IconButton
            label="New conversation"
            onClick={async () => {
              await newConversation()
              setView('chat')
            }}
          >
            <Plus className="size-4" />
          </IconButton>
          <IconButton
            label="History"
            active={view === 'history'}
            onClick={() => setView(view === 'history' ? 'chat' : 'history')}
          >
            <History className="size-4" />
          </IconButton>
        </>
      )}
      <IconButton label="Settings" onClick={() => void api.window.openSettings()}>
        <Settings className="size-4" />
      </IconButton>
      <IconButton label="Minimize" onClick={() => void api.window.minimize()}>
        <Minus className="size-4" />
      </IconButton>
      <IconButton label="Hide assistant" onClick={() => void api.window.hide()}>
        <X className="size-4" />
      </IconButton>
    </header>
  )
}
