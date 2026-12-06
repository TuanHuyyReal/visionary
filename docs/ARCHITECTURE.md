# Architecture

## Processes

```
┌────────────────────────── Main process (trusted) ───────────────────────────┐
│  windows · tray · shortcuts · screen capture · image processing              │
│  AI providers · prompt/context building · Supabase auth + data + storage     │
│  API-key vault · settings · IPC validation                                   │
└───────────────▲───────────────────────────────────────────────▲──────────────┘
                │ named IPC channels only (Zod-validated,       │ HTTPS
                │ sender- and channel-checked)                  ▼
      ┌─────────┴──────────┐                         OpenAI · Gemini · Supabase
      │  Preload (bridge)  │  contextBridge: fixed API, no ipcRenderer
      └─────────▲──────────┘
                │ window.visionary
   ┌────────────┴───────────── Renderer (untrusted) ──────────────────────────┐
   │ Assistant window · Capture overlay · Settings window (one bundle, 3 routes)│
   │ React + Zustand. No keys, no tokens, no paths, no Node.                   │
   └───────────────────────────────────────────────────────────────────────────┘
```

Every network request originates in the main process. The renderer never sees an API key, a Supabase
token, a Supabase URL, a file path, or a storage path.

## Capture flow

```
shortcut ─▶ CaptureService
              1. hide assistant, wait for the compositor
              2. ScreenGrabber: desktopCapturer at physical resolution; trust the bitmap that came back
              3. SelectionManager: overlay window with the screenshot as background
                     user drags ─▶ overlay reports CSS-pixel rect + its own size
              4. mapSelectionToImage: scale = bitmapSize / overlaySize, edges rounded, clamped
              5. ImageProcessor (Sharp): crop · fit within 2000px · JPEG q85, 4:4:4 chroma
              6. AttachmentService: pending attachment (local temp file), preview to the assistant
```

A capture is **pending and local** until a question is sent. Only then does it become a database record
and, if the user enabled sync, a Storage object. Abandoned captures never touch the account.

## Question flow

```
Composer ─▶ ai:send ─▶ AIOrchestrator.send
   ensure conversation (create on first question) ─▶ save question ─▶ commit screenshot
   for each provider (1, or 2 in Compare), independently:
       PromptBuilder: system prompt + history + screenshots within a token budget
       provider.stream() ─▶ ai:stream events (start · chunk · done · error · cancelled)
       idle timeout · limited retries (only before any text) · save answer
```

- **Context.** The first screenshot is pinned: it is always sent, whatever else is trimmed. Older middle
  turns are dropped first; at most three screenshots per request. After a Compare turn each provider
  continues from its own earlier answer.
- **Failure isolation.** Compare runs two streams with their own request IDs. One failing never hides the
  other. A provider is never silently swapped for another.
- **Cancellation.** Stop aborts the request and keeps the text that had arrived. A stop that arrives
  while the request is still being prepared is honoured too.
- **Unsaved answers.** If the account cannot be reached after an answer streams, it is still shown and
  flagged as unsaved.

## Data model (Supabase)

| Table         | Notes                                                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------------------------- |
| `sessions`    | `user_id` defaults to `auth.uid()`; `unique (id, user_id)`                                                           |
| `messages`    | `seq` identity gives insertion order; `response_group_id` links Compare answers; composite FK to the owner's session |
| `attachments` | metadata only; `storage_path` must start with the owner's ID; `message_id` set null on message delete                |
| `screenshots` | private Storage bucket, 10 MB, JPEG/PNG; policies match the first folder to `auth.uid()`                             |

Row Level Security is on for every table, `anon` has no grants, and a trigger keeps
`sessions.updated_at` current. Supabase offers no cascade to Storage, so the app removes objects first
and refuses to delete a conversation whose objects it could not remove.

The app talks to PostgREST through `supabase-js` with the user's JWT, so RLS always applies. A direct
database connection (for example an ORM) would bypass it, which is why Drizzle was dropped.

## Security decisions

| Decision                                                                                   | Reason                                                                            |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Supabase client lives in main; session stored through `safeStorage`                        | Tokens never reach the page; a stolen profile folder yields nothing readable      |
| Only the anon key is accepted; secret keys abort startup                                   | The key ships in the binary; RLS is the real protection                           |
| IPC wrapper checks sender window, main frame, trusted URL, channel permission, then schema | A compromised or navigated page cannot call another window's channels             |
| Overlay calls honoured only from the overlay that is currently open                        | Prevents spoofed selections                                                       |
| Attachment paths validated against managed folders before every read, write and delete     | Path traversal is impossible even with a bad record                               |
| Supabase IDs used as folder names are validated as UUIDs                                   | An ID can never act as a path                                                     |
| Prod CSP injected at build; navigation and `window.open` locked; permissions denied        | Limits what a rendered answer can do                                              |
| Model output is rendered as Markdown with raw HTML disabled                                | Prompt-injected markup cannot become a script or image beacon                     |
| `selectCipher`: test cipher only when `!app.isPackaged` and an explicit variable is set    | Lets automated tests run without an OS keyring; an installed app cannot enable it |

## Deliberate departures from the original brief

- **Supabase instead of SQLite + Drizzle**, with sign-in, RLS and optional screenshot sync. The brief
  originally excluded authentication and cloud sync; they were added by request.
- **A new conversation is a local draft** and is written to the account on its first question.
- **A second shortcut** (show/hide, default Ctrl + Alt + Space) exists so the assistant can be opened and
  hidden without capturing.
- **Settings are local**, not synced.
