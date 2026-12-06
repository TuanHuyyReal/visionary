// End-to-end smoke test: the real built app (Electron) against a fake Supabase.
//   npm run test:e2e            (needs a display: on Linux use `xvfb-run -a -s "-screen 0 1600x1000x24" ...`)
// E2E_SCALE=1.5 runs the same flow with a 150% display scale factor.
import { createRequire } from 'node:module'
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import sharp from 'sharp'
import { EMAIL, PASSWORD, startFakeSupabase } from './fakeSupabase.mjs'
import { failureCount, sleep, step, until } from './harness.mjs'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '../..')
const scale = Number(process.env.E2E_SCALE ?? 1)
const shots = process.env.E2E_SHOTS ?? join(tmpdir(), `visionary-e2e-${scale}`)
mkdirSync(shots, { recursive: true })

const supa = await startFakeSupabase()
const userData = mkdtempSync(join(tmpdir(), 'visionary-e2e-profile-'))
console.log(`Visionary e2e  scale=${scale}  screenshots -> ${shots}`)

const app = await electron.launch({
  executablePath: require('electron'),
  args: ['.', '--no-sandbox', '--disable-gpu', `--force-device-scale-factor=${scale}`],
  cwd: root,
  env: {
    ...process.env,
    VISIONARY_USER_DATA_DIR: userData,
    VISIONARY_SUPABASE_URL: supa.url,
    VISIONARY_SUPABASE_ANON_KEY: 'sb_publishable_e2e_key'
  }
})

const windowByHash = (hash) => app.windows().find((w) => w.url().endsWith(`#/${hash}`))
const floating = await app.firstWindow()
await floating.waitForLoadState('domcontentloaded')
// Playwright emulates a light colour scheme by default; turn that off so the app's real theme shows.
await floating.emulateMedia({ colorScheme: null })
const shot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`) })

await step('window is isolated: no Node, no ipcRenderer, only the approved API', async () => {
  const facts = await floating.evaluate(() => ({
    require: typeof require,
    process: typeof process,
    ipc: typeof window.ipcRenderer,
    electron: typeof window.electron,
    api: Object.keys(window.visionary).sort()
  }))
  assert.deepEqual(facts, {
    require: 'undefined',
    process: 'undefined',
    ipc: 'undefined',
    electron: 'undefined',
    api: [
      'ai',
      'app',
      'auth',
      'capture',
      'onNotice',
      'overlay',
      'sessions',
      'settings',
      'storage',
      'window'
    ]
  })
})

await step('webPreferences: contextIsolation on, nodeIntegration off, sandbox on', async () => {
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
    return {
      contextIsolation: p.contextIsolation,
      nodeIntegration: p.nodeIntegration,
      sandbox: p.sandbox,
      webSecurity: p.webSecurity
    }
  })
  assert.deepEqual(prefs, {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true
  })
})

await step('signed out: account data is refused and nothing reaches the database', async () => {
  const result = await floating.evaluate(() => window.visionary.sessions.list())
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'AUTH_REQUIRED')
  assert.equal(supa.log.filter((l) => l.includes('/rest/v1/')).length, 0)
})

await step('sign-in screen is shown first', async () => {
  await floating.getByRole('heading', { name: 'Sign in to Visionary' }).waitFor()
  await shot(floating, '01-sign-in')
})

await step('wrong password shows a clear message', async () => {
  await floating.getByLabel('Email').fill(EMAIL)
  await floating.getByLabel('Password').fill('not-the-password')
  await floating.getByRole('button', { name: 'Sign in', exact: true }).click()
  await floating.getByText('The email or password is incorrect.').waitFor()
})

await step('signing in opens the empty state with the capture shortcut', async () => {
  await floating.getByLabel('Password').fill(PASSWORD)
  await floating.getByRole('button', { name: 'Sign in', exact: true }).click()
  await floating.getByText('See it. Ask it. Understand it.').waitFor()
  assert.ok((await floating.locator('kbd').allTextContents()).includes('Ctrl'))
  await shot(floating, '02-empty-state')
})

await step('default theme is dark, set through nativeTheme by the main process', async () => {
  const native = await app.evaluate(({ nativeTheme }) => ({
    source: nativeTheme.themeSource,
    dark: nativeTheme.shouldUseDarkColors
  }))
  assert.deepEqual(native, { source: 'dark', dark: true })
  const background = await floating.evaluate(() => getComputedStyle(document.body).backgroundColor)
  assert.equal(background, 'rgb(22, 23, 27)')
  await shot(floating, '02b-empty-state-dark')
})

await step("IPC sender checks: a window cannot call another window's channels", async () => {
  const overlay = await floating.evaluate(() => window.visionary.overlay.getFrame())
  assert.equal(overlay.error?.code, 'IPC_FORBIDDEN')
  const key = await floating.evaluate(() =>
    window.visionary.settings.saveKey('openai', 'sk-should-not-work-1234')
  )
  assert.equal(key.error?.code, 'IPC_FORBIDDEN')
  const bad = await floating.evaluate(() => window.visionary.sessions.get('not-a-uuid'))
  assert.equal(bad.error?.code, 'IPC_VALIDATION')
})

await step('global shortcuts are registered and the assistant is always on top', async () => {
  const facts = await app.evaluate(({ globalShortcut, BrowserWindow }) => ({
    capture: globalShortcut.isRegistered('Control+Shift+Space'),
    toggle: globalShortcut.isRegistered('Control+Alt+Space'),
    onTop: BrowserWindow.getAllWindows()[0].isAlwaysOnTop(),
    width: BrowserWindow.getAllWindows()[0].getBounds().width
  }))
  assert.deepEqual(
    { ...facts, width: undefined },
    { capture: true, toggle: true, onTop: true, width: undefined }
  )
  assert.ok(Math.abs(facts.width - 440) <= 2, `assistant width ${facts.width}`)
})

// ------------------------------------------------------------------------------ capture pipeline
let preview
await step(
  'capture: assistant hides itself, overlay appears, selected region is cropped correctly',
  async () => {
    // Make sure the assistant is visible, then park a plain red window exactly under it. If the
    // assistant were still on screen at capture time, the capture would show its dark UI instead.
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.show()
    })
    const geometry = await app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows()[0]
      const { x, y, width, height } = win.getBounds()
      const red = new BrowserWindow({
        x,
        y,
        width,
        height,
        frame: false,
        show: true,
        focusable: false,
        backgroundColor: '#ff0000',
        skipTaskbar: true
      })
      red.setAlwaysOnTop(false)
      global.__redWindow = red
      return {
        x,
        y,
        width,
        height,
        display: screen.getPrimaryDisplay().bounds,
        factor: screen.getPrimaryDisplay().scaleFactor
      }
    })
    assert.equal(geometry.factor, scale, 'display scale factor')
    await sleep(500)

    await floating.evaluate(() => window.visionary.capture.start())
    await until(() => windowByHash('capture'), 'overlay window')
    const overlay = windowByHash('capture')
    await until(
      () =>
        app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some(
            (w) => w.isVisible() && w.isAlwaysOnTop() && w.getBounds().width > 1000
          )
        ),
      'overlay to be shown'
    )

    const state = await app.evaluate(({ BrowserWindow, screen }) => {
      const wins = BrowserWindow.getAllWindows()
      const floatingWin = wins.find((w) => w.webContents.getURL().endsWith('#/floating'))
      const overlayWin = wins.find((w) => w.webContents.getURL().endsWith('#/capture'))
      const d = screen.getPrimaryDisplay()
      return {
        floatingVisible: floatingWin.isVisible(),
        overlay: overlayWin.getBounds(),
        display: d.bounds
      }
    })
    assert.equal(state.floatingVisible, false, 'assistant must be hidden while capturing')
    // Some window systems size a frameless transparent window a pixel short; the selection maths
    // uses the overlay's measured size, so a pixel of slack is harmless.
    for (const key of ['x', 'y', 'width', 'height']) {
      assert.ok(
        Math.abs(state.overlay[key] - state.display[key]) <= 2,
        `overlay ${key}: ${state.overlay[key]} vs display ${state.display[key]}`
      )
    }

    const inner = await overlay.evaluate(() => ({
      w: innerWidth,
      h: innerHeight,
      dpr: devicePixelRatio
    }))
    assert.ok(Math.abs(inner.w - state.display.width) <= 2)
    assert.equal(inner.dpr, scale)

    // Drag a 300x200 (logical px) region inside the red window.
    const x0 = geometry.x + 40
    const y0 = geometry.y + 40
    await overlay.mouse.move(x0, y0)
    await overlay.mouse.down()
    await overlay.mouse.move(x0 + 150, y0 + 100, { steps: 5 })
    await overlay.mouse.move(x0 + 300, y0 + 200, { steps: 5 })
    await overlay.mouse.up()
    await overlay.getByText(`${Math.round(300 * scale)} × ${Math.round(200 * scale)}`).waitFor()
    await shot(overlay, '03-overlay-selection')
    // The overlay closes as soon as Enter is handled, so the press may report a closed target.
    await overlay.keyboard.press('Enter').catch(() => undefined)

    await floating.locator('img[alt="Captured screenshot"]').first().waitFor({ timeout: 10000 })
    const src = await floating.locator('img[alt="Captured screenshot"]').first().getAttribute('src')
    assert.match(src, /^data:image\/jpeg;base64,/)
    preview = Buffer.from(src.split(',')[1], 'base64')
    const meta = await sharp(preview).metadata()
    assert.equal(meta.width, Math.round(300 * scale), 'cropped width in real pixels')
    assert.equal(meta.height, Math.round(200 * scale), 'cropped height in real pixels')
    const { channels } = await sharp(preview).stats()
    const [r, g, b] = channels.map((c) => c.mean)
    assert.ok(
      r > 235 && g < 25 && b < 25,
      `expected a red crop, got rgb(${r.toFixed(0)}, ${g.toFixed(0)}, ${b.toFixed(0)})`
    )
    await shot(floating, '04-screenshot-preview')
  }
)

await step('capture: Escape cancels and brings the assistant back', async () => {
  await floating.evaluate(() => window.visionary.capture.start())
  await until(() => windowByHash('capture'), 'overlay window')
  const overlay = windowByHash('capture')
  await until(
    () =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some((w) => w.isVisible() && w.getBounds().width > 1000)
      ),
    'overlay to be shown'
  )
  await overlay.keyboard.press('Escape').catch(() => undefined)
  await until(() => !windowByHash('capture'), 'overlay to close')
  await until(
    () =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().endsWith('#/floating'))
          .isVisible()
      ),
    'assistant to return'
  )
  await floating.locator('img[alt="Captured screenshot"]').first().waitFor()
})

await step(
  'question with the screenshot: conversation is created in the account, screenshot attached',
  async () => {
    const sessionId = await floating.evaluate(async () => {
      const pending = await window.visionary.capture.getPending()
      return pending.data.sessionId
    })
    const pendingId = await floating.evaluate(
      async () => (await window.visionary.capture.getPending()).data.id
    )
    assert.equal(supa.tables.sessions.length, 0, 'nothing is stored before the first question')
    const sent = await floating.evaluate(
      ({ sessionId, pendingId }) =>
        window.visionary.ai.send({
          sessionId,
          prompt: 'What is wrong with this code?',
          attachmentId: pendingId,
          mode: 'openai'
        }),
      { sessionId, pendingId }
    )
    assert.equal(sent.ok, true, JSON.stringify(sent))
    await until(
      () => supa.tables.attachments.length === 1 && supa.tables.messages.length >= 1,
      'rows to be written'
    )
    assert.equal(supa.tables.sessions.length, 1)
    assert.equal(supa.tables.sessions[0].title, 'What is wrong with this code?')
    assert.equal(supa.tables.messages[0].role, 'user')
    assert.equal(supa.tables.attachments[0].message_id, supa.tables.messages[0].id)
    assert.equal(
      supa.tables.attachments[0].storage_path ?? null,
      null,
      'not synced unless the user enabled it'
    )
    // No provider key is configured, so the answer is a clear error rather than a crash.
    await floating
      .getByText(/Add your OpenAI API key/)
      .first()
      .waitFor()
    await shot(floating, '05-missing-key-error')
    const local = readdirSync(join(userData, 'screenshots', '11111111-1111-4111-8111-111111111111'))
    assert.equal(local.length, 1, 'the sent screenshot is kept on this device')
  }
)

// ------------------------------------------------------------------------------ settings
let settings
await step('settings window opens with all sections', async () => {
  await floating.evaluate(() => window.visionary.window.openSettings())
  await until(() => windowByHash('settings'), 'settings window')
  settings = windowByHash('settings')
  await settings.emulateMedia({ colorScheme: null })
  await settings.getByRole('heading', { name: 'General' }).waitFor()
  for (const name of ['General', 'AI providers', 'Shortcuts', 'Storage', 'Account']) {
    await settings.getByRole('button', { name }).click()
    await settings.getByRole('heading', { name }).waitFor()
  }
  await settings.getByRole('button', { name: 'General' }).click()
  await shot(settings, '06-settings-general')
})

await step(
  'settings: API keys cannot be saved without OS-level encryption, and the UI says so',
  async () => {
    await settings.getByRole('button', { name: 'AI providers' }).click()
    await settings.getByLabel('OpenAI API key').fill('sk-test-1234567890abcdef')
    assert.equal(
      await settings.getByRole('button', { name: 'Save', exact: true }).first().isDisabled(),
      true
    )
    await settings
      .getByText(/cannot encrypt secrets/)
      .first()
      .waitFor()
    await shot(settings, '07-settings-providers')
    const exposed = await settings.evaluate(async () =>
      JSON.stringify((await window.visionary.settings.get()).data)
    )
    assert.doesNotMatch(exposed, /sk-|apiKey|AIza/)
  }
)

await step(
  'settings: changing the capture shortcut keeps the old one if the new one is invalid',
  async () => {
    await settings.getByRole('button', { name: 'Shortcuts' }).click()
    const captureButton = settings.getByRole('button', { name: /^Capture screen:/ })
    await captureButton.click()
    await settings.keyboard.press('Control+Alt+Space') // identical to the show/hide shortcut
    await settings.getByText('Capture and show/hide need different shortcuts.').waitFor()
    const still = await app.evaluate(({ globalShortcut }) =>
      globalShortcut.isRegistered('Control+Shift+Space')
    )
    assert.equal(still, true)
  }
)

await step('settings: a valid new shortcut replaces the old one', async () => {
  const captureButton = settings.getByRole('button', { name: /^Capture screen:/ })
  await captureButton.click()
  await settings.keyboard.press('Control+Shift+K')
  await settings.getByRole('button', { name: /^Capture screen: Ctrl \+ Shift \+ K/ }).waitFor()
  const facts = await app.evaluate(({ globalShortcut }) => ({
    next: globalShortcut.isRegistered('Control+Shift+K'),
    previous: globalShortcut.isRegistered('Control+Shift+Space')
  }))
  assert.deepEqual(facts, { next: true, previous: false })
  await shot(settings, '08-settings-shortcuts')
})

await step('settings: theme switches and is saved', async () => {
  await settings.getByRole('button', { name: 'General' }).click()
  const dark = await settings.evaluate(() => getComputedStyle(document.body).backgroundColor)
  await settings.getByRole('radio', { name: 'Light' }).click()
  await until(
    async () =>
      (await settings.evaluate(() => getComputedStyle(document.body).backgroundColor)) !== dark,
    'light theme'
  )
  await shot(settings, '09-settings-light')
  await settings.getByRole('radio', { name: 'Dark' }).click()
  const saved = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8'))
  assert.equal(saved.captureShortcut, 'Control+Shift+K')
  assert.equal(saved.theme, 'dark')
})

await step('settings: storage shows the account contents', async () => {
  await settings.getByRole('button', { name: 'Storage' }).click()
  await settings.getByText('Conversations', { exact: true }).waitFor()
  await settings.getByText('Screenshots', { exact: true }).waitFor()
  await shot(settings, '10-settings-storage')
})

await step('deleting a conversation removes it, its messages and its screenshot', async () => {
  const id = supa.tables.sessions[0].id
  const result = await floating.evaluate((id) => window.visionary.sessions.remove(id), id)
  assert.equal(result.ok, true)
  assert.equal(supa.tables.sessions.length, 0)
  assert.equal(supa.tables.messages.length, 0)
  assert.equal(supa.tables.attachments.length, 0)
  assert.equal(
    readdirSync(join(userData, 'screenshots', '11111111-1111-4111-8111-111111111111')).length,
    0
  )
})

await step('signing out returns to the sign-in screen and ends the session', async () => {
  await settings.getByRole('button', { name: 'Account' }).click()
  await settings.getByRole('button', { name: 'Sign out' }).click()
  await floating.getByRole('heading', { name: 'Sign in to Visionary' }).waitFor()
  const after = await floating.evaluate(() => window.visionary.sessions.list())
  assert.equal(after.error?.code, 'AUTH_REQUIRED')
})

await step('no token or secret is written to disk in plain text', async () => {
  const walk = (dir) =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f)
      const info = lstatSync(p)
      if (info.isSymbolicLink()) return []
      return info.isDirectory()
        ? f === 'Cache' || f === 'GPUCache' || f === 'Code Cache'
          ? []
          : walk(p)
        : [p]
    })
  for (const file of walk(userData)) {
    if (/Cookies|Local Storage|Session Storage|IndexedDB|Network|\.ldb|\.log$|LOCK|LOG/.test(file))
      continue
    const text = readFileSync(file).toString('latin1')
    assert.ok(
      !text.includes('e2e.access.token') && !text.includes('e2e-refresh'),
      `token found in ${file}`
    )
  }
})

await app.close()
await supa.close()
rmSync(userData, { recursive: true, force: true })
console.log(
  failureCount() === 0 ? '\nAll end-to-end steps passed.' : `\n${failureCount()} step(s) failed.`
)
process.exit(failureCount() === 0 ? 0 : 1)
