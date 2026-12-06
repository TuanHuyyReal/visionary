import { app } from 'electron'
import { IPC } from '@shared/ipc'
import { AppException } from '@shared/errors'
import type { AppInfo, AttachmentPreview, StreamEvent } from '@shared/types'
import {
  cancelRequestSchema,
  captureStartSchema,
  emptySchema,
  idOnlySchema,
  imageRequestSchema,
  providerOnlySchema,
  saveKeySchema,
  selectionSchema,
  sendRequestSchema,
  settingsPatchSchema,
  signInSchema,
  signUpSchema,
  testKeySchema
} from '@shared/validators'
import type { Ipc } from './index'
import type { Services } from '../container'

/** Wires every invoke channel to a service. All validation happens in the `Ipc` wrapper. */
export function registerHandlers(ipc: Ipc, s: Services): void {
  // ---------------------------------------------------------------- app and windows
  ipc.handle(IPC.app.info, emptySchema, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    userDataPath: s.paths.userData
  }))
  ipc.handle(IPC.window.minimize, emptySchema, () => s.windows.minimizeFloating())
  ipc.handle(IPC.window.hide, emptySchema, () => s.windows.hideFloating())
  ipc.handle(IPC.window.openSettings, emptySchema, () => s.windows.openSettings())

  // ---------------------------------------------------------------- account
  ipc.handle(IPC.auth.state, emptySchema, () => s.auth.getState())
  ipc.handle(IPC.auth.signIn, signInSchema, (p) => s.auth.signIn(p.email, p.password))
  ipc.handle(IPC.auth.signUp, signUpSchema, (p) => s.auth.signUp(p.email, p.password))
  ipc.handle(IPC.auth.signOut, emptySchema, () => s.auth.signOut())

  // ---------------------------------------------------------------- capture
  ipc.handle(IPC.capture.start, captureStartSchema, (p) => {
    // Not awaited: the capture flow lasts as long as the user takes to choose a region.
    void s.capture.start({ sessionId: p?.sessionId })
  })
  ipc.handle(IPC.capture.pending, emptySchema, (): Promise<AttachmentPreview | null> =>
    s.attachments.getLatestPendingPreview()
  )
  ipc.handle(IPC.capture.discard, idOnlySchema, (p) => s.attachments.discardPending(p.id))
  ipc.handle(IPC.capture.image, imageRequestSchema, (p) =>
    s.attachments.getImageDataUrl(p.attachmentId, p.variant)
  )

  // ---------------------------------------------------------------- selection overlay
  ipc.handle(IPC.overlay.getFrame, emptySchema, (_p, { sender }) => {
    assertOverlay(s, sender.id)
    return s.selection.getFrame()
  })
  ipc.handle(IPC.overlay.ready, emptySchema, (_p, { sender }) => {
    assertOverlay(s, sender.id)
    s.selection.markReady()
  })
  ipc.handle(IPC.overlay.submit, selectionSchema, (selection, { sender }) => {
    assertOverlay(s, sender.id)
    s.selection.submit(selection)
  })
  ipc.handle(IPC.overlay.cancel, emptySchema, (_p, { sender }) => {
    assertOverlay(s, sender.id)
    s.selection.cancel()
  })

  // ---------------------------------------------------------------- AI
  ipc.handle(IPC.ai.send, sendRequestSchema, (request, { sender }) => {
    const emit = (event: StreamEvent) => {
      if (!sender.isDestroyed()) sender.send(IPC.ai.stream, event)
    }
    return s.orchestrator.send(request, emit)
  })
  ipc.handle(IPC.ai.cancel, cancelRequestSchema, (target) => s.orchestrator.cancel(target))

  // ---------------------------------------------------------------- conversations
  ipc.handle(IPC.sessions.list, emptySchema, () => s.sessions.list())
  ipc.handle(IPC.sessions.create, emptySchema, () => s.sessions.createDraft())
  ipc.handle(IPC.sessions.get, idOnlySchema, (p) => s.sessions.get(p.id))
  ipc.handle(IPC.sessions.remove, idOnlySchema, (p) => s.sessions.remove(p.id))

  // ---------------------------------------------------------------- settings
  ipc.handle(IPC.settings.get, emptySchema, () => s.settingsController.getState())
  ipc.handle(IPC.settings.update, settingsPatchSchema, (patch) =>
    s.settingsController.update(patch)
  )
  ipc.handle(IPC.settings.saveKey, saveKeySchema, (p) =>
    s.settingsController.saveKey(p.provider, p.apiKey)
  )
  ipc.handle(IPC.settings.deleteKey, providerOnlySchema, (p) =>
    s.settingsController.deleteKey(p.provider)
  )
  ipc.handle(IPC.settings.testKey, testKeySchema, (p) =>
    s.settingsController.testKey(p.provider, p.model)
  )

  // ---------------------------------------------------------------- storage
  ipc.handle(IPC.storage.stats, emptySchema, () => s.sessions.stats())
  ipc.handle(IPC.storage.deleteScreenshots, emptySchema, async () => {
    await s.attachments.deleteAllScreenshots()
    return s.sessions.stats()
  })
  ipc.handle(IPC.storage.clearHistory, emptySchema, async () => {
    await s.sessions.clearAll()
    return s.sessions.stats()
  })
}

/** Overlay calls are only honoured from the overlay window that is currently on screen. */
function assertOverlay(s: Services, webContentsId: number): void {
  if (!s.selection.owns(webContentsId)) {
    throw new AppException('IPC_FORBIDDEN', 'No capture overlay is active for this window.')
  }
}
