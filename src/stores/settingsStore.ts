import { create } from 'zustand'
import type { AppSettings, Provider, SettingsState } from '@shared/types'
import { api, messageOf } from '@/lib/api'

/** Public settings only. API keys never reach the renderer; only whether one is configured does. */
interface SettingsStore {
  state: SettingsState | null
  error: string | null
  init: () => Promise<() => void>
  update: (patch: Partial<AppSettings>) => Promise<void>
  saveKey: (provider: Provider, apiKey: string) => Promise<void>
  deleteKey: (provider: Provider) => Promise<void>
  testKey: (provider: Provider, model?: string) => Promise<{ model: string }>
}

export const useSettingsStore = create<SettingsStore>((set) => ({
  state: null,
  error: null,

  async init() {
    const off = api.settings.onChanged((state) => set({ state }))
    try {
      set({ state: await api.settings.get() })
    } catch (error) {
      set({ error: messageOf(error) })
    }
    return off
  },

  async update(patch) {
    set({ state: await api.settings.update(patch) })
  },

  async saveKey(provider, apiKey) {
    set({ state: await api.settings.saveKey(provider, apiKey) })
  },

  async deleteKey(provider) {
    set({ state: await api.settings.deleteKey(provider) })
  },

  testKey: (provider, model) => api.settings.testKey(provider, model)
}))
