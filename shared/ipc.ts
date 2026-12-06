import type { WindowKind } from './types'

/**
 * Every IPC channel in the application. Channel names are explicit; nothing is exposed generically.
 * `invoke` channels are renderer-to-main requests, `event` channels are main-to-renderer pushes.
 */
export const IPC = {
  app: {
    info: 'app:info'
  },
  auth: {
    state: 'auth:state',
    signIn: 'auth:sign-in',
    signUp: 'auth:sign-up',
    signOut: 'auth:sign-out',
    changed: 'auth:changed'
  },
  window: {
    minimize: 'window:minimize',
    hide: 'window:hide',
    openSettings: 'window:open-settings',
    shown: 'window:shown'
  },
  capture: {
    start: 'capture:start',
    pending: 'capture:pending',
    attachment: 'capture:attachment',
    discard: 'capture:discard',
    image: 'capture:image'
  },
  overlay: {
    getFrame: 'overlay:get-frame',
    ready: 'overlay:ready',
    submit: 'overlay:submit',
    cancel: 'overlay:cancel'
  },
  ai: {
    send: 'ai:send',
    cancel: 'ai:cancel',
    stream: 'ai:stream'
  },
  sessions: {
    list: 'sessions:list',
    create: 'sessions:create',
    get: 'sessions:get',
    remove: 'sessions:remove'
  },
  settings: {
    get: 'settings:get',
    update: 'settings:update',
    changed: 'settings:changed',
    saveKey: 'settings:save-key',
    deleteKey: 'settings:delete-key',
    testKey: 'settings:test-key'
  },
  storage: {
    stats: 'storage:stats',
    deleteScreenshots: 'storage:delete-screenshots',
    clearHistory: 'storage:clear-history'
  },
  notice: 'app:notice'
} as const

type Leaves<T> = T extends string ? T : { [K in keyof T]: Leaves<T[K]> }[keyof T]
export type IpcChannel = Leaves<typeof IPC>

/** Which windows are allowed to call each invoke channel. Enforced in the main process. */
export const CHANNEL_ACCESS: Record<string, readonly WindowKind[]> = {
  [IPC.app.info]: ['floating', 'settings'],
  [IPC.auth.state]: ['floating', 'settings'],
  [IPC.auth.signIn]: ['floating'],
  [IPC.auth.signUp]: ['floating'],
  [IPC.auth.signOut]: ['floating', 'settings'],
  [IPC.window.minimize]: ['floating'],
  [IPC.window.hide]: ['floating'],
  [IPC.window.openSettings]: ['floating'],
  [IPC.capture.start]: ['floating'],
  [IPC.capture.pending]: ['floating'],
  [IPC.capture.discard]: ['floating'],
  [IPC.capture.image]: ['floating'],
  [IPC.overlay.getFrame]: ['capture'],
  [IPC.overlay.ready]: ['capture'],
  [IPC.overlay.submit]: ['capture'],
  [IPC.overlay.cancel]: ['capture'],
  [IPC.ai.send]: ['floating'],
  [IPC.ai.cancel]: ['floating'],
  [IPC.sessions.list]: ['floating'],
  [IPC.sessions.create]: ['floating'],
  [IPC.sessions.get]: ['floating'],
  [IPC.sessions.remove]: ['floating'],
  [IPC.settings.get]: ['floating', 'settings'],
  [IPC.settings.update]: ['settings', 'floating'],
  [IPC.settings.saveKey]: ['settings'],
  [IPC.settings.deleteKey]: ['settings'],
  [IPC.settings.testKey]: ['settings'],
  [IPC.storage.stats]: ['settings'],
  [IPC.storage.deleteScreenshots]: ['settings'],
  [IPC.storage.clearHistory]: ['settings']
}
