// End-to-end product flow with fake OpenAI, Gemini and Supabase servers:
// keys -> capture -> question -> streaming -> follow-up context -> provider switch -> Compare ->
// partial failure -> cancel -> restart persistence -> delete.
// Needs a display and the insecure test cipher (see selectCipher.ts), because CI containers have no OS keyring:
//   xvfb-run -a -s "-screen 0 1600x1000x24" node tests/e2e/flow.mjs
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { EMAIL, PASSWORD, USER_ID, startFakeSupabase } from './fakeSupabase.mjs'
import { GEMINI_KEY, OPENAI_KEY, startFakeProviders } from './fakeProviders.mjs'
import { failureCount, launchApp, shotsDir, sleep, step, until } from './harness.mjs'

const shots = shotsDir('visionary-flow')
const supa = await startFakeSupabase()
const providers = await startFakeProviders()
const userData = mkdtempSync(join(tmpdir(), 'visionary-flow-profile-'))
const env = { ...providers.env, VISIONARY_INSECURE_TEST_CIPHER: '1' }
console.log(`Visionary product flow  screenshots -> ${shots}`)

let session = await launchApp({ userData, supabaseUrl: supa.url, env })
let { app, floating, windowByHash } = session
const shot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`) })
const question = () => floating.getByLabel('Your question')
const ask = async (text) => {
  await question().fill(text)
  await question().press('Enter')
}
const answers = () => floating.locator('.prose-msg')
const assistantRows = () => supa.tables.messages.filter((m) => m.role === 'assistant')

async function showAssistant() {
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().endsWith('#/floating'))
      .show()
  )
}

async function openSettings() {
  await floating.evaluate(() => window.visionary.window.openSettings())
  await until(() => windowByHash('settings'), 'settings window')
  const page = windowByHash('settings')
  await page.emulateMedia({ colorScheme: null })
  return page
}

async function captureRegion() {
  await showAssistant()
  await floating.evaluate(() => window.visionary.capture.start())
  await until(() => windowByHash('capture'), 'overlay')
  const overlay = windowByHash('capture')
  await until(
    () =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some((w) => w.isVisible() && w.getBounds().width > 1000)
      ),
    'overlay shown'
  )
  await overlay.mouse.move(200, 200)
  await overlay.mouse.down()
  await overlay.mouse.move(520, 420, { steps: 6 })
  await overlay.mouse.up()
  await overlay.keyboard.press('Enter').catch(() => undefined)
  await floating.locator('img[alt="Captured screenshot"]').first().waitFor({ timeout: 10000 })
}

const providerCard = (page, name) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name }) })

await step('sign in', async () => {
  await floating.getByLabel('Email').fill(EMAIL)
  await floating.getByLabel('Password').fill(PASSWORD)
  await floating.getByRole('button', { name: 'Sign in', exact: true }).click()
  await floating.getByText('See it. Ask it. Understand it.').waitFor()
})

let settings
await step(
  'settings: a wrong key is rejected clearly, then the right keys are saved and encrypted',
  async () => {
    settings = await openSettings()
    await settings.getByRole('button', { name: 'AI providers' }).click()
    const openai = providerCard(settings, 'OpenAI')
    await openai.getByLabel('OpenAI API key').fill('sk-wrong-key-12345678')
    await openai.getByRole('button', { name: 'Save', exact: true }).click()
    await openai.getByText('Key saved and encrypted.').waitFor()
    await openai.getByRole('button', { name: 'Test connection' }).click()
    await openai.getByText(/rejected the API key/).waitFor()

    await openai.getByLabel('OpenAI API key').fill(OPENAI_KEY)
    await openai.getByRole('button', { name: 'Update' }).click()
    await openai.getByText('Key saved and encrypted.').waitFor()
    await openai.getByRole('button', { name: 'Test connection' }).click()
    await openai.getByText(/Connected\. OpenAI accepted the key and the model gpt-5\.5/).waitFor()

    const gemini = providerCard(settings, 'Gemini')
    await gemini.getByLabel('Gemini API key').fill(GEMINI_KEY)
    await gemini.getByRole('button', { name: 'Save', exact: true }).click()
    await gemini.getByText('Key saved and encrypted.').waitFor()
    await gemini.getByRole('button', { name: 'Test connection' }).click()
    await gemini.getByText(/Connected\. Gemini accepted the key/).waitFor()
    await shot(settings, '01-providers-configured')

    const stored = readFileSync(join(userData, 'provider-keys.json'), 'utf8')
    assert.ok(
      !stored.includes(OPENAI_KEY) && !stored.includes(GEMINI_KEY),
      'keys must not be stored in plain text'
    )
    const exposed = await settings.evaluate(async () =>
      JSON.stringify((await window.visionary.settings.get()).data)
    )
    assert.ok(
      !exposed.includes(OPENAI_KEY) && !/apiKey/.test(exposed),
      'the page must never receive a key'
    )
  }
)

await step('settings: an unknown model is reported, and can be corrected', async () => {
  const openai = providerCard(settings, 'OpenAI')
  const model = openai.getByLabel('OpenAI model ID')
  await model.fill('bad-model')
  await model.press('Enter')
  await openai.getByText('Model saved.').waitFor()
  await openai.getByRole('button', { name: 'Test connection' }).click()
  await openai.getByText(/does not recognise this model/).waitFor()
  await model.fill('gpt-5.5')
  await model.press('Enter')
  await openai.getByText('Model saved.').waitFor()
})

await step(
  'first question: screenshot and question stream into the window and are saved to the account',
  async () => {
    await captureRegion()
    assert.equal(supa.tables.sessions.length, 0)
    await floating
      .getByText(/Sending this will upload the screenshot and your question to OpenAI \(gpt-5\.5\)/)
      .waitFor()
    await shot(floating, '02-ready-to-ask')
    await ask('What is wrong with this code?')
    await floating.getByText(/Answer from OpenAI\./).waitFor()
    await floating.getByText(/Images in request: 1 \(earlier turns 0, latest 1\)/).waitFor()
    assert.equal(
      await floating.locator('img[alt="Captured screenshot"]').count(),
      0,
      'the pending preview is replaced by the sent message'
    )
    await floating.locator('img[alt="Screenshot you sent"]').waitFor()
    await until(() => assistantRows().length === 1, 'answer to be saved')
    const [row] = assistantRows()
    assert.equal(row.provider, 'openai')
    assert.equal(row.model, 'gpt-5.5')
    assert.equal(row.input_tokens, 12)
    assert.equal(row.output_tokens, 7)
    assert.equal(supa.tables.sessions[0].title, 'What is wrong with this code?')
    assert.equal(supa.tables.attachments[0].message_id, supa.tables.messages[0].id)
    const request = providers.requests.openai[0]
    assert.equal(request.stream, true)
    assert.equal(request.store, false)
    assert.match(request.instructions, /Inspect the screenshot carefully/)
    await shot(floating, '03-first-answer')
  }
)

await step(
  'follow-up: the original screenshot is still sent, and code renders highlighted with a copy button',
  async () => {
    await ask('Can you optimize it? Show the code')
    await floating.getByText(/Images in request: 1 \(earlier turns 1, latest 0\)/).waitFor()
    const followUp = providers.requests.openai.at(-1)
    assert.equal(followUp.input.length, 3)
    assert.ok(
      followUp.input[0].content.some((c) => c.type === 'input_image'),
      'the first turn carries the original screenshot'
    )
    assert.ok(
      !followUp.input[2].content.some((c) => c.type === 'input_image'),
      'the new question carries no second copy'
    )
    assert.equal(followUp.input[1].role, 'assistant')
    await floating.locator('pre code .hljs-keyword').first().waitFor()
    await floating.getByRole('button', { name: 'Copy code' }).last().click()
    await floating.getByRole('button', { name: 'Copied' }).waitFor()
    await shot(floating, '04-follow-up-code')
  }
)

await step('switching to Gemini keeps the conversation and the screenshot', async () => {
  await floating.getByRole('radio', { name: /Gemini/ }).click()
  await ask('And what does Gemini think?')
  await floating.getByText(/Answer from Gemini\./).waitFor()
  const sent = providers.requests.gemini[0]
  assert.deepEqual(
    sent.contents.map((c) => c.role),
    ['user', 'model', 'user', 'model', 'user']
  )
  assert.ok(
    sent.contents[0].parts.some((p) => p.inlineData),
    'original screenshot as inline data'
  )
  assert.ok(sent.systemInstruction, 'system instruction sent')
  await until(() => assistantRows().at(-1)?.provider === 'gemini', 'Gemini answer to be saved')
  assert.equal(assistantRows().at(-1).input_tokens, 21)
})

await step('Compare: both answers in switchable tabs, saved under one group', async () => {
  await floating.getByRole('radio', { name: /Compare/ }).click()
  await ask('Compare these please')
  await floating.getByRole('tab', { name: /OpenAI/ }).waitFor()
  await floating.getByRole('tab', { name: /Gemini/ }).waitFor()
  await floating
    .getByText(/Answer from OpenAI\./)
    .last()
    .waitFor()
  await floating.getByRole('tab', { name: /Gemini/ }).click()
  await floating
    .getByText(/Answer from Gemini\./)
    .last()
    .waitFor()
  await shot(floating, '05-compare-gemini-tab')
  await floating.getByRole('tab', { name: /OpenAI/ }).click()
  await until(() => assistantRows().length === 5, 'both answers to be saved')
  const [a, b] = assistantRows().slice(-2)
  assert.equal(a.response_group_id, b.response_group_id)
  assert.deepEqual([a.provider, b.provider].sort(), ['gemini', 'openai'])
})

await step('Compare: when one provider fails the other answer is still shown', async () => {
  await ask('fail-openai please')
  await floating
    .getByRole('tab', { name: /Gemini/ })
    .last()
    .click()
  await floating
    .getByText(/Answer from Gemini\./)
    .last()
    .waitFor()
  await floating
    .getByRole('tab', { name: /OpenAI/ })
    .last()
    .click()
  await floating
    .getByRole('alert')
    .filter({ hasText: /too many requests/ })
    .waitFor({ timeout: 12000 })
  await shot(floating, '06-compare-partial-failure')
  const attempts = providers.requests.openai.filter((r) =>
    JSON.stringify(r.input).includes('fail-openai')
  ).length
  assert.equal(attempts, 3, 'one try plus two limited retries for a rate limit')
  await until(() => assistantRows().length === 6, 'Gemini answer to be saved')
  assert.equal(assistantRows().at(-1).provider, 'gemini')
})

await step('Stop: cancels streaming and keeps what had arrived', async () => {
  await floating.getByRole('radio', { name: /^OpenAI/ }).click()
  await ask('slow answer please')
  // The newest answer is the last rendered block; wait until real text has streamed into it.
  await until(
    async () =>
      (
        (await answers()
          .last()
          .innerText()
          .catch(() => '')) ?? ''
      ).includes('Images in request'),
    'the new answer to start streaming'
  )
  await floating.getByRole('button', { name: 'Stop' }).click()
  await floating.getByRole('button', { name: 'Send' }).waitFor()
  await until(() => assistantRows().length === 7, 'partial answer to be saved')
  const partial = assistantRows().at(-1).content
  assert.ok(
    partial.startsWith('Answer from OpenAI.') && !partial.includes('word39'),
    `only part of the answer was kept; saved ${partial.length} chars: ${JSON.stringify(partial.slice(0, 160))} ... ${JSON.stringify(partial.slice(-40))}`
  )
  assert.equal(
    await floating
      .getByRole('alert')
      .filter({ hasText: /stopped|wrong/i })
      .count(),
    0,
    'stopping is not an error'
  )
})

await step('restart: signed in, history and original screenshot are still there', async () => {
  const sentScreenshots = readdirSync(join(userData, 'screenshots', USER_ID))
  assert.equal(sentScreenshots.length, 1)
  await app.close()
  session = await launchApp({ userData, supabaseUrl: supa.url, env })
  ;({ app, floating, windowByHash } = session)
  await floating.getByText('See it. Ask it. Understand it.').waitFor({ timeout: 10000 })
  await floating.getByRole('button', { name: 'History' }).click()
  await floating.getByText('What is wrong with this code?').waitFor()
  await shot(floating, '07-history')
  await floating.getByText('What is wrong with this code?').click()
  await floating.locator('img[alt="Screenshot you sent"]').waitFor()
  assert.ok((await answers().count()) >= 4)
  await ask('After the restart, what is in the picture?')
  await floating
    .getByText(/Images in request: 1 \(earlier turns 1, latest 0\)/)
    .last()
    .waitFor()
  const request = providers.requests.openai.at(-1)
  assert.ok(
    request.input[0].content.some((c) => c.type === 'input_image'),
    'screenshot loaded from disk after the restart'
  )
})

await step('deleting a conversation from History removes it everywhere', async () => {
  await floating.getByRole('button', { name: 'History' }).click()
  const row = floating.getByRole('button', { name: /^Delete What is wrong/ })
  await row.click({ force: true })
  await floating.getByRole('button', { name: 'Delete', exact: true }).click({ force: true })
  await until(() => supa.tables.sessions.length === 0, 'conversation to be deleted')
  assert.equal(supa.tables.messages.length, 0)
  assert.equal(supa.tables.attachments.length, 0)
  assert.equal(readdirSync(join(userData, 'screenshots', USER_ID)).length, 0)
  await floating.getByText('Conversations you start will appear here.').waitFor()
})

await step('nothing secret is on disk in plain text, and logs hold no keys', async () => {
  const log = join(userData, 'logs', 'visionary.log')
  if (existsSync(log)) {
    const text = readFileSync(log, 'utf8')
    for (const secret of [OPENAI_KEY, GEMINI_KEY, 'e2e.access.token', PASSWORD])
      assert.ok(!text.includes(secret), `log contains ${secret}`)
  }
  for (const file of ['settings.json', 'provider-keys.json', 'auth-session.bin']) {
    const p = join(userData, file)
    if (!existsSync(p)) continue
    const text = readFileSync(p).toString('latin1')
    for (const secret of [OPENAI_KEY, GEMINI_KEY, 'e2e.access.token', 'e2e-refresh', PASSWORD])
      assert.ok(!text.includes(secret), `${file} contains ${secret}`)
  }
})

await sleep(100)
await app.close()
await Promise.all([supa.close(), providers.close()])
rmSync(userData, { recursive: true, force: true })
console.log(
  failureCount() === 0 ? '\nAll product-flow steps passed.' : `\n${failureCount()} step(s) failed.`
)
process.exit(failureCount() === 0 ? 0 : 1)
