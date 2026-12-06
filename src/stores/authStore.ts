import { create } from 'zustand'
import type { AuthState } from '@shared/types'
import { api, messageOf } from '@/lib/api'

interface AuthStore {
  state: AuthState | null
  busy: boolean
  /** Message from the last failed attempt, or a note such as "check your email". */
  error: string | null
  info: string | null
  init: () => Promise<() => void>
  signIn: (email: string, password: string) => Promise<void>
  signUp: (email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  clearMessages: () => void
}

export const useAuthStore = create<AuthStore>((set) => ({
  state: null,
  busy: false,
  error: null,
  info: null,

  async init() {
    const off = api.auth.onChanged((state) => set({ state }))
    try {
      set({ state: await api.auth.getState() })
    } catch (error) {
      set({ error: messageOf(error) })
    }
    return off
  },

  async signIn(email, password) {
    set({ busy: true, error: null, info: null })
    try {
      set({ state: await api.auth.signIn(email, password) })
    } catch (error) {
      set({ error: messageOf(error) })
    } finally {
      set({ busy: false })
    }
  },

  async signUp(email, password) {
    set({ busy: true, error: null, info: null })
    try {
      const result = await api.auth.signUp(email, password)
      if (result.status === 'confirmation_required') {
        set({ info: 'Account created. Open the confirmation link we emailed you, then sign in.' })
      }
    } catch (error) {
      set({ error: messageOf(error) })
    } finally {
      set({ busy: false })
    }
  },

  async signOut() {
    set({ busy: true, error: null })
    try {
      set({ state: await api.auth.signOut() })
    } catch (error) {
      set({ error: messageOf(error) })
    } finally {
      set({ busy: false })
    }
  },

  clearMessages: () => set({ error: null, info: null })
}))
