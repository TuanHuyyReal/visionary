import { motion } from 'framer-motion'
import { useEffect, useMemo } from 'react'
import { Composer } from '@/components/chat/Composer'
import { EmptyState } from '@/components/chat/EmptyState'
import { MessageList } from '@/components/chat/MessageList'
import { NoticeStack } from '@/components/chat/NoticeStack'
import { ScreenshotPreview } from '@/components/chat/ScreenshotPreview'
import { Spinner } from '@/components/ui/primitives'
import { api, messageOf } from '@/lib/api'
import { AuthScreen, SetupNotice } from '@/features/auth/AuthScreen'
import { buildTurns } from '@/features/conversation/turns'
import { HistoryPanel } from '@/features/history/HistoryPanel'
import { useAssistantStore } from '@/stores/assistantStore'
import { useAuthStore } from '@/stores/authStore'
import { useConversationStore } from '@/stores/conversationStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { TitleBar } from './TitleBar'

/** Connects the window to the main process: events in, initial state out. */
function useBootstrap(): void {
  useEffect(() => {
    const assistant = useAssistantStore.getState()
    const conversation = useConversationStore.getState()
    const cleanups: Array<() => void> = []
    const later = (promise: Promise<() => void>) => void promise.then((off) => cleanups.push(off))

    later(useAuthStore.getState().init())
    later(useSettingsStore.getState().init())
    cleanups.push(api.ai.onStream((event) => conversation.applyStreamEvent(event)))
    cleanups.push(api.window.onShown(() => assistant.markShown()))
    cleanups.push(api.onNotice((notice) => assistant.pushNotice(notice)))
    cleanups.push(
      api.capture.onAttachment((attachment) => {
        const current = useConversationStore.getState().active
        assistant.setPending(attachment)
        assistant.setView('chat')
        // A recapture belongs to the open conversation; a new capture starts its own.
        if (current?.id !== attachment.sessionId)
          void useConversationStore.getState().openDraft(attachment.sessionId)
      })
    )

    // The window may open after a capture finished (for example while signed out).
    void api.capture
      .getPending()
      .then((pending) => {
        if (!pending) return
        assistant.setPending(pending)
        void useConversationStore.getState().openDraft(pending.sessionId)
      })
      .catch((error) => assistant.pushNotice({ level: 'warning', message: messageOf(error) }))

    return () => cleanups.forEach((off) => off())
  }, [])
}

export function AssistantWindow() {
  useBootstrap()

  const auth = useAuthStore((s) => s.state)
  const settingsState = useSettingsStore((s) => s.state)
  const {
    mode,
    setMode,
    applyDefaultMode,
    view,
    pending,
    showNonce,
    startCapture,
    discardPending,
    setPending
  } = useAssistantStore()
  const {
    active,
    messages,
    attachments,
    streams,
    unsaved,
    sending,
    error,
    send,
    stop,
    newConversation,
    openDraft
  } = useConversationStore()

  const userId = auth?.user?.id ?? null
  const defaultMode = settingsState?.settings.defaultMode

  useEffect(() => {
    if (defaultMode) applyDefaultMode(defaultMode)
  }, [defaultMode, applyDefaultMode])

  // Once signed in, make sure a conversation is open (or the pending capture's draft).
  useEffect(() => {
    if (!userId || active) return
    if (pending) void openDraft(pending.sessionId)
    else void newConversation()
  }, [userId, active, pending, openDraft, newConversation])

  // Signing out clears everything that belonged to the account.
  useEffect(() => {
    if (userId) return
    useConversationStore.setState({
      active: null,
      messages: [],
      attachments: [],
      streams: {},
      sessions: []
    })
  }, [userId])

  const turns = useMemo(() => buildTurns(messages, streams, unsaved), [messages, streams, unsaved])
  const streaming = Object.values(streams).some((s) => s.status === 'streaming')
  const screenshot = pending && active && pending.sessionId === active.id ? pending : null
  const hasConversation = turns.length > 0
  const openSettings = () => void api.window.openSettings()

  const handleSend = async (prompt: string) => {
    const ok = await send({ prompt, mode, attachmentId: screenshot?.id })
    if (ok && screenshot) setPending(null)
    return ok
  }

  let body: React.ReactNode
  if (!auth) {
    body = (
      <div className="grid flex-1 place-items-center">
        <Spinner />
      </div>
    )
  } else if (!auth.configured) {
    body = <SetupNotice />
  } else if (!auth.user) {
    body = <AuthScreen />
  } else if (view === 'history') {
    body = <HistoryPanel />
  } else {
    body = (
      <>
        {!hasConversation && !screenshot ? (
          <EmptyState
            shortcut={settingsState?.settings.captureShortcut ?? 'Control+Shift+Space'}
            onCapture={() => void startCapture()}
            busy={useAssistantStore.getState().captureStarting}
          />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            {screenshot && (
              <div className="px-3 pt-3">
                <ScreenshotPreview
                  attachment={screenshot}
                  disabled={streaming || sending}
                  onRecapture={() => void startCapture(active?.id)}
                  onRemove={() => void discardPending()}
                />
                {!hasConversation && (
                  <p className="mt-3 text-center text-dim">
                    Ask a question about this screenshot below.
                  </p>
                )}
              </div>
            )}
            {hasConversation && (
              <MessageList turns={turns} attachments={attachments} onOpenSettings={openSettings} />
            )}
          </div>
        )}
        {error && (
          <p
            role="alert"
            className="selectable border-t border-line bg-danger/10 px-3 py-2 text-sm text-danger"
          >
            {error}
          </p>
        )}
        <Composer
          mode={mode}
          onModeChange={setMode}
          status={settingsState?.providers ?? null}
          settings={settingsState?.settings ?? null}
          hasScreenshot={screenshot !== null}
          streaming={streaming}
          sending={sending}
          focusSignal={showNonce + (pending ? 1000 : 0)}
          onSend={handleSend}
          onStop={stop}
          onOpenSettings={openSettings}
        />
      </>
    )
  }

  return (
    <motion.div
      key={showNonce}
      initial={{ opacity: 0, y: 8, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.16, ease: 'easeOut' }}
      className="relative flex h-full flex-col overflow-hidden bg-bg"
    >
      <TitleBar settings={settingsState?.settings ?? null} signedIn={!!auth?.user} />
      <NoticeStack />
      {body}
    </motion.div>
  )
}
