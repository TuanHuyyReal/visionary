# Known limitations and verification status

This lists what has been checked, how, and what has not. Nothing here is claimed beyond that.

## Verified

| Area                                                                                                                                         | How                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Logic: coordinate mapping, context building, providers, retries, cancel, Compare, attachments, storage, IPC checks, shortcuts, UI components | ~250 unit/component tests                                                                                                                                                                                              |
| Database schema, RLS, storage policies                                                                                                       | Real migration on PostgreSQL 16, 28 attacks as two users and anonymous. The policies were also weakened on purpose to confirm the tests fail when they should                                                          |
| supabase-js requests (auth, queries, storage)                                                                                                | Real `supabase-js` against a fake HTTP server, checking URLs, headers, bodies and error mapping                                                                                                                        |
| The built Electron app                                                                                                                       | Driven by Playwright on Linux/X11 at 100%, 125% and 150% display scale: sign-in, real screen capture, mouse selection, crop correctness, assistant hidden during capture, Escape, settings, shortcuts, theme, deletion |
| Full product flow                                                                                                                            | Same harness with fake OpenAI, Gemini and Supabase servers: key handling, streaming, follow-up screenshot context, provider switch, Compare, partial failure with retries, Stop, restart persistence, deletion         |
| Windows packaging layout                                                                                                                     | `electron-builder --win --dir` produced `win-unpacked` with the app, icons and the Windows build of Sharp outside the asar                                                                                             |

## Not verified

1. **Real Windows.** Nothing has run on Windows: DPAPI via `safeStorage`, real DPI scaling, tray, global
   shortcut conflicts with real programs, always-on-top over other apps. The scaling maths is tested at
   100/125/150% on X11, which exercises the same code path but not Windows' own behaviour.
2. **The installer.** The NSIS `.exe` could not be completed in the Linux environment used to build this
   (it needs Wine, which crashed there). Build it on Windows with `npm run package:win`. Install,
   launch and uninstall on a clean machine remain to be checked.
3. **Real OpenAI and Gemini.** No real API request was made. Request shapes were taken from the installed
   SDK typings and current documentation, and exercised against fakes. Default model IDs
   (`gpt-5.5`, `gemini-3.7-flash`) come from current docs and may change; users can type any ID.
4. **A real Supabase project.** Auth emails, rate limits, the project's Storage limits and real network
   behaviour are untested. Schema and policies were tested on plain PostgreSQL with small stand-ins for
   `auth.uid()` and `storage.objects`.
5. **Real keyring.** On Linux the end-to-end flow uses a test-only cipher that is unreachable in a
   packaged app. Encryption at rest on Windows is therefore unverified; the unit tests prove the plumbing
   with a fake cipher.

## Product limitations

- Primary monitor only. The capture service is structured so more can be added.
- Needs an internet connection to read or write conversations. Capturing works offline, but there is no
  local queue: if the account cannot be reached the question fails with a clear message.
- No password reset and no social sign-in. Both need a redirect target (a web page or a registered
  `visionary://` protocol), which the project does not define yet.
- Deleting a Supabase user removes their rows but not their Storage objects (Supabase does not cascade).
  Use "Clear history" in Settings first.
- The retention setting deletes from the whole account, including data other devices created.
- Screenshots sent with history off, or with sync off from another device, are unavailable later. Their
  records are removed lazily when the conversation is opened.
- Mathematical notation is preserved as text, not typeset (no LaTeX renderer).
- Token budgeting uses a character-based estimate, not the providers' tokenizers.
- Exclusive-fullscreen applications are drawn above ordinary windows, so the overlay cannot cover them.
- The renderer bundle is about 2 MB because of syntax highlighting; it loads from disk, not the network.
- Settings are per device and are not synced.
- The installer is unsigned, so Windows SmartScreen will warn until a certificate is configured.
