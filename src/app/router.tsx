import { lazy, Suspense, useEffect, useState } from 'react'
import type { WindowKind } from '@shared/types'
import { AssistantWindow } from '@/features/assistant/AssistantWindow'

const CaptureOverlay = lazy(() => import('@/features/capture/CaptureOverlay'))
const SettingsWindow = lazy(() => import('@/features/settings/SettingsWindow'))

/** Which window this renderer is, from the hash the main process loaded it with. */
export function parseWindowKind(hash: string): WindowKind {
  const route = hash.replace(/^#\/?/, '')
  return route === 'capture' || route === 'settings' ? route : 'floating'
}

export function Router() {
  const [kind, setKind] = useState(() => parseWindowKind(window.location.hash))
  useEffect(() => {
    const onChange = () => setKind(parseWindowKind(window.location.hash))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle('overlay', kind === 'capture')
  }, [kind])

  return (
    <Suspense fallback={null}>
      {kind === 'capture' ? (
        <CaptureOverlay />
      ) : kind === 'settings' ? (
        <SettingsWindow />
      ) : (
        <AssistantWindow />
      )}
    </Suspense>
  )
}
