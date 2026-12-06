import { MessageSquare, Plus, Trash2 } from 'lucide-react'
import { useEffect } from 'react'
import { Button, ConfirmButton, Spinner } from '@/components/ui/primitives'
import { timeAgo } from '@/lib/format'
import { useAssistantStore } from '@/stores/assistantStore'
import { useConversationStore } from '@/stores/conversationStore'

/** Recent conversations: open, delete, or start a new one. Compact enough for the floating window. */
export function HistoryPanel() {
  const { sessions, active, loading, listSessions, openSession, removeSession, newConversation } =
    useConversationStore()
  const setView = useAssistantStore((s) => s.setView)

  useEffect(() => {
    void listSessions()
  }, [listSessions])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-3 py-2.5">
        <h2 className="text-[13px] font-semibold">History</h2>
        <Button
          size="sm"
          variant="secondary"
          icon={<Plus className="size-3.5" aria-hidden />}
          onClick={async () => {
            await newConversation()
            setView('chat')
          }}
        >
          New conversation
        </Button>
      </div>
      {loading && sessions.length === 0 ? (
        <div className="grid flex-1 place-items-center">
          <Spinner />
        </div>
      ) : sessions.length === 0 ? (
        <div className="grid flex-1 place-items-center px-8 text-center text-dim">
          <div>
            <MessageSquare className="mx-auto mb-2 size-5 text-faint" aria-hidden />
            Conversations you start will appear here.
          </div>
        </div>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {sessions.map((session) => (
            <li key={session.id} className="group">
              <div
                className={`flex items-center gap-1 rounded-lg px-2 py-1.5 hover:bg-surface ${active?.id === session.id ? 'bg-surface' : ''}`}
              >
                <button
                  type="button"
                  onClick={async () => {
                    await openSession(session.id)
                    setView('chat')
                  }}
                  className="no-drag min-w-0 flex-1 text-left"
                >
                  <span className="block truncate font-medium">{session.title}</span>
                  <span className="block text-xs text-faint">{timeAgo(session.updatedAt)}</span>
                </button>
                <span className="opacity-0 transition focus-within:opacity-100 group-hover:opacity-100">
                  <ConfirmButton
                    label=""
                    ariaLabel={`Delete ${session.title}`}
                    confirmLabel="Delete"
                    icon={<Trash2 className="size-3.5" aria-hidden />}
                    onConfirm={() => removeSession(session.id)}
                  />
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
