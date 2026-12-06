import { HardDrive, Keyboard, KeyRound, SlidersHorizontal, User } from 'lucide-react'
import { useEffect, useState, type ComponentType } from 'react'
import { LogoMark, Spinner } from '@/components/ui/primitives'
import { cn } from '@/lib/format'
import { useAuthStore } from '@/stores/authStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { AccountSection } from './sections/AccountSection'
import { GeneralSection } from './sections/GeneralSection'
import { ProvidersSection } from './sections/ProvidersSection'
import { ShortcutsSection } from './sections/ShortcutsSection'
import { StorageSection } from './sections/StorageSection'

type SectionId = 'general' | 'providers' | 'shortcuts' | 'storage' | 'account'

const SECTIONS: Array<{
  id: SectionId
  label: string
  icon: ComponentType<{ className?: string }>
}> = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'providers', label: 'AI providers', icon: KeyRound },
  { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard },
  { id: 'storage', label: 'Storage', icon: HardDrive },
  { id: 'account', label: 'Account', icon: User }
]

export default function SettingsWindow() {
  const state = useSettingsStore((s) => s.state)
  const error = useSettingsStore((s) => s.error)
  const auth = useAuthStore((s) => s.state)
  const [section, setSection] = useState<SectionId>('general')

  useEffect(() => {
    const cleanups: Array<() => void> = []
    void useSettingsStore
      .getState()
      .init()
      .then((off) => cleanups.push(off))
    void useAuthStore
      .getState()
      .init()
      .then((off) => cleanups.push(off))
    return () => cleanups.forEach((off) => off())
  }, [])

  return (
    <div className="flex h-full flex-col bg-bg">
      {/* The native window buttons are drawn over the right end of this bar. */}
      <header className="drag flex h-11 shrink-0 items-center gap-2 border-b border-line pl-4">
        <LogoMark className="size-4 text-accent" />
        <span className="font-semibold tracking-tight">Settings</span>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Settings sections" className="w-48 shrink-0 border-r border-line p-2">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              aria-current={section === id ? 'page' : undefined}
              className={cn(
                'no-drag mb-0.5 flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition',
                section === id ? 'bg-raised text-ink' : 'text-dim hover:bg-surface hover:text-ink'
              )}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </button>
          ))}
        </nav>
        <main className="min-w-0 flex-1 overflow-y-auto px-8 py-6">
          <div className="mx-auto max-w-xl">
            <h1 className="mb-4 text-lg font-semibold">
              {SECTIONS.find((s) => s.id === section)?.label}
            </h1>
            {!state ? (
              error ? (
                <p role="alert" className="text-danger">
                  {error}
                </p>
              ) : (
                <Spinner />
              )
            ) : section === 'general' ? (
              <GeneralSection settings={state.settings} />
            ) : section === 'providers' ? (
              <ProvidersSection state={state} />
            ) : section === 'shortcuts' ? (
              <ShortcutsSection state={state} />
            ) : section === 'storage' ? (
              <StorageSection settings={state.settings} />
            ) : auth ? (
              <AccountSection auth={auth} />
            ) : (
              <Spinner />
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
