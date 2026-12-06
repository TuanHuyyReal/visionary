import { create } from 'zustand'
import type {
  AppError,
  AttachmentRef,
  ChatMessage,
  ProviderMode,
  Session,
  StreamEvent
} from '@shared/types'
import { api, messageOf } from '@/lib/api'

export interface StreamState {
  requestId: string
  sessionId: string
  responseGroupId: string
  provider: 'openai' | 'gemini'
  model: string
  text: string
  /** Finished answers leave `streams` and become messages; only live and failed ones stay. */
  status: 'streaming' | 'error'
  error?: AppError
}

export interface ConversationData {
  active: Session | null
  messages: ChatMessage[]
  streams: Record<string, StreamState>
  /** IDs of answers that were shown but could not be saved to the account. */
  unsaved: Record<string, true>
}

const upsertMessage = (messages: ChatMessage[], message: ChatMessage): ChatMessage[] =>
  messages.some((m) => m.id === message.id)
    ? messages.map((m) => (m.id === message.id ? message : m))
    : [...messages, message]

/**
 * Folds one streaming event into the conversation. Pure so it can be tested without a window.
 * Events carry the full identity of their request, so one that arrives before its `start` (or for
 * a conversation that is not open) is handled safely.
 */
export function reduceStreamEvent(
  state: ConversationData,
  event: StreamEvent
): Partial<ConversationData> {
  if (event.sessionId !== state.active?.id) return {}
  const identity = {
    requestId: event.requestId,
    sessionId: event.sessionId,
    responseGroupId: event.responseGroupId,
    provider: event.provider,
    model: event.model
  }
  const existing: StreamState = state.streams[event.requestId] ?? {
    ...identity,
    text: '',
    status: 'streaming'
  }

  switch (event.type) {
    case 'start':
      return { streams: { ...state.streams, [event.requestId]: existing } }
    case 'chunk':
      return {
        streams: {
          ...state.streams,
          [event.requestId]: { ...existing, text: existing.text + event.text }
        }
      }
    case 'done': {
      const { [event.requestId]: _finished, ...rest } = state.streams
      return {
        streams: rest,
        messages: upsertMessage(state.messages, event.message),
        unsaved: event.saved ? state.unsaved : { ...state.unsaved, [event.message.id]: true }
      }
    }
    case 'cancelled': {
      const { [event.requestId]: _stopped, ...rest } = state.streams
      return {
        streams: rest,
        messages: event.message ? upsertMessage(state.messages, event.message) : state.messages
      }
    }
    case 'error':
      return {
        streams: {
          ...state.streams,
          [event.requestId]: { ...existing, status: 'error', error: event.error }
        }
      }
  }
}

const localDraft = (id: string): Session => {
  const now = Date.now()
  return { id, title: 'New conversation', status: 'draft', createdAt: now, updatedAt: now }
}

interface ConversationStore extends ConversationData {
  attachments: AttachmentRef[]
  sessions: Session[]
  loading: boolean
  sending: boolean
  error: string | null

  listSessions: () => Promise<void>
  openSession: (id: string) => Promise<void>
  /** Opens a conversation that exists only locally, such as the one a fresh capture belongs to. */
  openDraft: (id: string) => Promise<void>
  newConversation: () => Promise<void>
  send: (input: {
    prompt: string
    mode: ProviderMode
    attachmentId?: string | undefined
  }) => Promise<boolean>
  stop: () => void
  removeSession: (id: string) => Promise<void>
  applyStreamEvent: (event: StreamEvent) => void
  clearError: () => void
}

export const useConversationStore = create<ConversationStore>((set, get) => {
  /** Drops the open conversation if it is an untouched local draft, with its pending screenshot. */
  const abandonDraft = (exceptId?: string) => {
    const { active, messages } = get()
    if (active?.status === 'draft' && active.id !== exceptId && messages.length === 0) {
      void api.sessions.remove(active.id).catch(() => undefined)
    }
  }

  return {
    active: null,
    messages: [],
    attachments: [],
    streams: {},
    unsaved: {},
    sessions: [],
    loading: false,
    sending: false,
    error: null,

    async listSessions() {
      try {
        set({ sessions: await api.sessions.list() })
      } catch (error) {
        set({ error: messageOf(error) })
      }
    },

    async openSession(id) {
      if (get().active?.id === id) return
      abandonDraft(id)
      set({ loading: true, error: null })
      try {
        const detail = await api.sessions.get(id)
        set({
          active: detail.session,
          messages: detail.messages,
          attachments: detail.attachments,
          streams: {},
          unsaved: {}
        })
      } catch (error) {
        set({ error: messageOf(error) })
      } finally {
        set({ loading: false })
      }
    },

    async openDraft(id) {
      if (get().active?.id === id) return
      abandonDraft(id)
      set({
        active: localDraft(id),
        messages: [],
        attachments: [],
        streams: {},
        unsaved: {},
        error: null
      })
    },

    async newConversation() {
      const { active, messages } = get()
      if (active?.status === 'draft' && messages.length === 0) return
      abandonDraft()
      set({ loading: true, error: null })
      try {
        const session = await api.sessions.create()
        set({ active: session, messages: [], attachments: [], streams: {}, unsaved: {} })
      } catch (error) {
        set({ error: messageOf(error) })
      } finally {
        set({ loading: false })
      }
    },

    async send({ prompt, mode, attachmentId }) {
      const { active } = get()
      if (!active || get().sending) return false
      set((s) => ({
        sending: true,
        error: null,
        // Failed answers from the previous question make way for the new ones.
        streams: Object.fromEntries(
          Object.entries(s.streams).filter(([, v]) => v.status === 'streaming')
        )
      }))
      try {
        const result = await api.ai.send({
          sessionId: active.id,
          prompt,
          mode,
          ...(attachmentId ? { attachmentId } : {})
        })
        set((s) => ({ messages: upsertMessage(s.messages, result.userMessage) }))
        // The conversation now exists in the account. Pick up its title and the attached screenshot.
        const detail = await api.sessions.get(active.id)
        set((s) => ({
          active: detail.session,
          attachments: detail.attachments,
          messages: detail.messages.reduce(upsertMessage, s.messages)
        }))
        void get().listSessions()
        return true
      } catch (error) {
        set({ error: messageOf(error) })
        return false
      } finally {
        set({ sending: false })
      }
    },

    stop() {
      const id = get().active?.id
      if (id) void api.ai.cancel({ sessionId: id }).catch(() => undefined)
    },

    async removeSession(id) {
      try {
        await api.sessions.remove(id)
        set((s) => ({ sessions: s.sessions.filter((x) => x.id !== id) }))
        if (get().active?.id === id) {
          set({ active: null, messages: [], attachments: [], streams: {} })
          await get().newConversation()
        }
      } catch (error) {
        set({ error: messageOf(error) })
      }
    },

    applyStreamEvent: (event) => set((s) => reduceStreamEvent(s, event)),
    clearError: () => set({ error: null })
  }
})
