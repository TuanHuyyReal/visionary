# Visionary

**See it. Ask it. Understand it.**

Visionary is a Windows desktop assistant. Press a global shortcut in any application, drag over part
of the screen, and ask OpenAI or Gemini a question about what you selected. Answers stream into a small
floating window, follow-up questions keep the original screenshot as context, and your conversations
are stored privately in your own Supabase account.

![Capture overlay](docs/screenshots/capture-overlay.png)

## How it works

1. Press **Ctrl + Shift + Space** (changeable) in any application.
2. Visionary hides its own window, captures the primary display, and shows a fullscreen overlay.
3. Drag a rectangle, then press **Enter** or click **Capture** (**Esc** cancels).
4. The cropped, optimised screenshot appears in the floating assistant.
5. Ask a question. Choose **OpenAI**, **Gemini**, or **Compare** (both, side by side in tabs).
6. The answer streams in. Ask follow-ups; the original screenshot stays attached as context.

Nothing is captured until you press the shortcut, and nothing leaves your machine until you press
send. The line above the prompt box always names the provider and model the screenshot will go to.

## Technology

| Area       | Choice                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------- |
| Desktop    | Electron 45, electron-vite, electron-builder (Windows NSIS)                                       |
| UI         | React 19, TypeScript (strict), Tailwind CSS 4, Framer Motion, Zustand, Lucide, React Markdown     |
| Images     | `desktopCapturer`, Sharp                                                                          |
| AI         | Official `openai` SDK (Responses API) and `@google/genai`, both streaming                         |
| Data       | Supabase: PostgreSQL (conversations, messages, metadata), Storage (synced screenshots), Auth, RLS |
| Validation | Zod on every IPC message                                                                          |
| Quality    | Vitest, Testing Library, Playwright (Electron), ESLint, Prettier                                  |

## Setup

### Prerequisites

- Windows 10 or 11, Node.js 22.12 or newer, npm
- A Supabase project (the free tier is enough)
- An OpenAI and/or Gemini API key (entered later, inside the app)

### 1. Create the database

In the Supabase dashboard open **SQL Editor** and run
[`supabase/migrations/20261203000000_init_visionary.sql`](supabase/migrations/20261203000000_init_visionary.sql)
(or `supabase link` then `supabase db push`). It creates the `sessions`, `messages` and `attachments`
tables, their Row Level Security policies, an update trigger, and a **private** `screenshots` bucket
whose policies only let a user touch the folder named after their own user ID.

Then check **Authentication → Providers → Email** is enabled. If "Confirm email" is on, new users must
click the emailed link before they can sign in; the app tells them so.

### 2. Configure the app

```bash
cp .env.example .env     # then fill in the project URL and the anon / publishable key
npm install
npm run dev
```

Use the **anon / publishable** key only. Visionary refuses to start with a `service_role` or secret key,
because this value ships inside the app.

### 3. Add your AI keys

Open **Settings → AI providers**, paste a key, press **Save**, then **Test connection**. Models are free
text with suggestions, because model IDs change; a wrong ID is reported by the connection test.

## Commands

| Command                                  | What it does                                                   |
| ---------------------------------------- | -------------------------------------------------------------- |
| `npm run dev`                            | Start the app with hot reload                                  |
| `npm run typecheck`                      | Strict TypeScript for main and renderer                        |
| `npm run lint`                           | ESLint                                                         |
| `npm test`                               | Unit and component tests                                       |
| `npm run test:rls`                       | Run the real migration on PostgreSQL and attack it (see below) |
| `npm run test:e2e` / `npm run test:flow` | Launch the built app and drive it (see below)                  |
| `npm run build`                          | Typecheck, then build main, preload and renderer into `out/`   |
| `npm run package:dir`                    | Unpacked Windows app in `release/win-unpacked`                 |
| `npm run package:win`                    | Windows installer in `release/`                                |

Build the installer **on Windows**. It is unsigned, so SmartScreen will warn until you add a code-signing
certificate to `electron-builder.yml`.

## Where things are stored

| What                              | Where                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------ |
| Conversations, messages, metadata | Your Supabase project (PostgreSQL), visible only to the signed-in user                     |
| Screenshots you sent              | `%APPDATA%\Visionary\screenshots\<account-id>\` and, if you turn on sync, Supabase Storage |
| Captures not sent yet             | `%TEMP%\visionary-screenshots\` (deleted when Visionary starts and quits)                  |
| Settings                          | `%APPDATA%\Visionary\settings.json` (no secrets)                                           |
| OpenAI / Gemini keys              | `%APPDATA%\Visionary\provider-keys.json`, encrypted with Windows data protection           |
| Supabase sign-in session          | `%APPDATA%\Visionary\auth-session.bin`, encrypted the same way                             |
| Logs                              | `%APPDATA%\Visionary\logs\visionary.log` (keys and image data are redacted)                |

## Security and privacy

- **Keys.** OpenAI and Gemini keys are encrypted with Electron `safeStorage` (DPAPI), used only in the
  main process, and never returned to the page. They are not stored in Supabase.
- **Isolation.** `contextIsolation` on, `nodeIntegration` off, sandbox on, strict CSP, navigation locked.
  The preload exposes a fixed API (no generic IPC). Every call is checked: sender window and page,
  per-channel permission, then a Zod schema.
- **No file paths in the page.** The page only sees attachment IDs and previews; the main process owns
  every path and re-validates it before reading.
- **Your data is yours.** Row Level Security makes the database refuse cross-user access even if the app
  had a bug. This is tested against a real PostgreSQL (see below).
- **Consent.** Capture happens only after the shortcut. Nothing is sent to a provider until you submit.
  A screenshot is uploaded to Supabase Storage only if you enabled sync **and** sent it.
- **No telemetry.** Nothing about screenshots, prompts or keys is sent anywhere except to the provider
  you chose and to your own Supabase project.

## Testing

- `npm test` runs about 250 unit and component tests: coordinate mapping at 100/125/150% scaling,
  prompt/context building, provider request shapes and streaming, error normalisation and retry policy,
  cancellation, Compare with partial failure, attachment lifecycle, secure storage, IPC validation,
  shortcut conflict handling, and the React components.
- `npm run test:rls` needs a PostgreSQL superuser URL:
  `VISIONARY_TEST_PG_URL=postgres://postgres:password@127.0.0.1:5432/postgres npm run test:rls`.
  It builds a throw-away database, applies the real migration, and checks isolation between two users,
  anonymous access, integrity constraints, cascades and the storage-bucket policies.
- `npm run test:e2e` and `npm run test:flow` launch the **built app** against fake Supabase, OpenAI and
  Gemini servers and drive it like a user (sign-in, real screen capture and mouse selection, settings,
  streaming, follow-up context, Compare, Stop, restart, deletion). They need a display; on Linux:
  `xvfb-run -a -s "-screen 0 1600x1000x24" node tests/e2e/smoke.mjs`. Set `E2E_SCALE=1.5` to run at 150%.

See [docs/KNOWN-LIMITATIONS.md](docs/KNOWN-LIMITATIONS.md) for exactly what has and has not been verified.

## Troubleshooting

| Symptom                                             | Fix                                                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| "Supabase is not configured"                        | Fill `.env` (`MAIN_VITE_SUPABASE_URL`, `MAIN_VITE_SUPABASE_ANON_KEY`) and rebuild.                      |
| The shortcut does nothing                           | Another app owns it. Settings → Shortcuts shows the error; pick a different combination.                |
| Cannot sign in right after sign-up                  | The project requires email confirmation. Open the link in the email first.                              |
| "Secure storage is not available"                   | Windows could not provide data protection for this user, so keys cannot be saved.                       |
| The model is rejected                               | Model names change. Settings → AI providers → Test connection, then enter a model your account can use. |
| The overlay cannot cover a fullscreen game or video | Exclusive-fullscreen programs draw above normal windows. Use borderless/windowed mode.                  |
| Screenshots are missing in an old conversation      | History was off when it was sent, or it was sent on another device with sync off. The text is kept.     |

## Project layout

```
electron/main      main process: windows, capture, AI, auth, Supabase access, IPC, security
electron/preload   the fixed bridge exposed to the page
shared             types, IPC contract, Zod validators, coordinate maths
src                React UI (assistant, capture overlay, settings)
supabase           SQL migration: tables, RLS, storage policies
tests              unit, renderer, SQL (RLS) and end-to-end tests
docs               architecture, known limitations, screenshots
```

More detail in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
