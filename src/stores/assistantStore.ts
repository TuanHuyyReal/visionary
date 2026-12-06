import { create } from 'zustand'
import type { AppNotice, AttachmentPreview, ProviderMode } from '@shared/types'
import { api, messageOf } from '@/lib/api'

export interface Notice extends AppNotice {
  id: number
}

export type AssistantView = 'chat' | 'history'

interface AssistantStore {
  /** Which provider(s) the next question goes to. Starts from the default in Settings. */
  mode: ProviderMode
  modeChosen: boolean
  view: AssistantView
  /** The screenshot waiting to be sent with the next question. */
  pending: AttachmentPreview | null
  /** Bumped every time the window is shown, to replay its entrance animation. */
  showNonce: number
  notices: Notice[]
  captureStarting: boolean

  setMode: (mode: ProviderMode) => void
  /** Adopts the Settings default, unless the user already picked a mode in this window. */
  applyDefaultMode: (mode: ProviderMode) => void
  setView: (view: AssistantView) => void
  setPending: (pending: AttachmentPreview | null) => void
  markShown: () => void
  pushNotice: (notice: AppNotice) => void
  dismissNotice: (id: number) => void
  startCapture: (sessionId?: string) => Promise<void>
  discardPending: () => Promise<void>
}

let noticeId = 0

export const useAssistantStore = create<AssistantStore>((set, get) => ({
  mode: 'openai',
  modeChosen: false,
  view: 'chat',
  pending: null,
  showNonce: 0,
  notices: [],
  captureStarting: false,

  setMode: (mode) => set({ mode, modeChosen: true }),
  applyDefaultMode: (mode) => {
    if (!get().modeChosen) set({ mode })
  },
  setView: (view) => set({ view }),
  setPending: (pending) => set({ pending }),
  markShown: () => set((s) => ({ showNonce: s.showNonce + 1 })),

  pushNotice: (notice) =>
    set((s) => ({ notices: [...s.notices.slice(-3), { ...notice, id: ++noticeId }] })),
  dismissNotice: (id) => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) })),

  async startCapture(sessionId) {
    if (get().captureStarting) return
    set({ captureStarting: true })
    try {
      await api.capture.start(sessionId)
    } catch (error) {
      get().pushNotice({ level: 'error', message: messageOf(error) })
    } finally {
      set({ captureStarting: false })
    }
  },

  async discardPending() {
    const pending = get().pending
    if (!pending) return
    set({ pending: null })
    try {
      await api.capture.discard(pending.id)
    } catch (error) {
      get().pushNotice({ level: 'warning', message: messageOf(error) })
    }
  }
}))
