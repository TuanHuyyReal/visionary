import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '../../shared/ipc'
import type { VisionaryApi, Unsubscribe } from '../../shared/types/api'

/** Subscribes to a main-to-renderer event. The raw IpcRendererEvent is never handed to the page. */
function subscribe<T>(channel: string, listener: (payload: T) => void): Unsubscribe {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: T) => listener(payload)
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

const invoke = <T>(channel: string, payload?: unknown) =>
  ipcRenderer.invoke(channel, payload) as Promise<T>

/**
 * The complete surface exposed to the page. Each method maps to exactly one named channel; there is
 * no generic invoke, no access to ipcRenderer, and nothing from Node. Main re-validates everything.
 */
const api: VisionaryApi = {
  app: {
    getInfo: () => invoke(IPC.app.info)
  },
  auth: {
    getState: () => invoke(IPC.auth.state),
    signIn: (email, password) => invoke(IPC.auth.signIn, { email, password }),
    signUp: (email, password) => invoke(IPC.auth.signUp, { email, password }),
    signOut: () => invoke(IPC.auth.signOut),
    onChanged: (listener) => subscribe(IPC.auth.changed, listener)
  },
  window: {
    minimize: () => invoke(IPC.window.minimize),
    hide: () => invoke(IPC.window.hide),
    openSettings: () => invoke(IPC.window.openSettings),
    onShown: (listener) => subscribe(IPC.window.shown, listener)
  },
  capture: {
    start: (sessionId) => invoke(IPC.capture.start, sessionId ? { sessionId } : undefined),
    getPending: () => invoke(IPC.capture.pending),
    discard: (id) => invoke(IPC.capture.discard, { id }),
    getImage: (attachmentId, variant) => invoke(IPC.capture.image, { attachmentId, variant }),
    onAttachment: (listener) => subscribe(IPC.capture.attachment, listener)
  },
  overlay: {
    getFrame: () => invoke(IPC.overlay.getFrame),
    ready: () => invoke(IPC.overlay.ready),
    submit: (selection) => invoke(IPC.overlay.submit, selection),
    cancel: () => invoke(IPC.overlay.cancel)
  },
  ai: {
    send: (request) => invoke(IPC.ai.send, request),
    cancel: (target) => invoke(IPC.ai.cancel, target),
    onStream: (listener) => subscribe(IPC.ai.stream, listener)
  },
  sessions: {
    list: () => invoke(IPC.sessions.list),
    create: () => invoke(IPC.sessions.create),
    get: (id) => invoke(IPC.sessions.get, { id }),
    remove: (id) => invoke(IPC.sessions.remove, { id })
  },
  settings: {
    get: () => invoke(IPC.settings.get),
    update: (patch) => invoke(IPC.settings.update, patch),
    saveKey: (provider, apiKey) => invoke(IPC.settings.saveKey, { provider, apiKey }),
    deleteKey: (provider) => invoke(IPC.settings.deleteKey, { provider }),
    testKey: (provider, model) => invoke(IPC.settings.testKey, { provider, model }),
    onChanged: (listener) => subscribe(IPC.settings.changed, listener)
  },
  storage: {
    getStats: () => invoke(IPC.storage.stats),
    deleteScreenshots: () => invoke(IPC.storage.deleteScreenshots),
    clearHistory: () => invoke(IPC.storage.clearHistory)
  },
  onNotice: (listener) => subscribe(IPC.notice, listener)
}

contextBridge.exposeInMainWorld('visionary', api)
