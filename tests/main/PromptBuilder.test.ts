import { describe, expect, it } from 'vitest'
import type { AttachmentRef, ChatMessage } from '@shared/types'
import { PromptBuilder, estimateTokens } from '../../electron/main/ai/PromptBuilder'
import type { NormalizedImage } from '../../electron/main/ai/types'

let n = 0
const msg = (over: Partial<ChatMessage> & Pick<ChatMessage, 'role' | 'content'>): ChatMessage => ({
  id: `m${++n}`,
  sessionId: 's1',
  provider: null,
  model: null,
  responseGroupId: null,
  inputTokens: null,
  outputTokens: null,
  createdAt: n,
  ...over
})
const attach = (id: string, messageId: string): AttachmentRef => ({
  id,
  sessionId: 's1',
  messageId,
  mimeType: 'image/jpeg',
  width: 10,
  height: 10,
  createdAt: 1
})
const loader = async (id: string): Promise<NormalizedImage | null> =>
  id.startsWith('missing')
    ? null
    : { attachmentId: id, mimeType: 'image/jpeg', base64: `b64-${id}` }

const builder = new PromptBuilder()
const base = { requestId: 'r1', model: 'm', loadImage: loader }

describe('PromptBuilder', () => {
  it('sends the first question with its screenshot as the prompt images', async () => {
    const first = msg({ role: 'user', content: 'What is wrong with this code?' })
    const req = await builder.build({
      ...base,
      provider: 'openai',
      sessionMessages: [first],
      attachments: [attach('img1', first.id)]
    })
    expect(req.prompt).toBe('What is wrong with this code?')
    expect(req.promptImages.map((i) => i.attachmentId)).toEqual(['img1'])
    expect(req.history).toEqual([])
    expect(req.attachmentId).toBe('img1')
  })

  it('keeps the original screenshot in follow-up requests', async () => {
    const q1 = msg({ role: 'user', content: 'What is wrong with this code?' })
    const a1 = msg({
      role: 'assistant',
      content: 'The loop is off by one.',
      provider: 'openai',
      responseGroupId: 'g1'
    })
    const q2 = msg({ role: 'user', content: 'Can you optimize it?' })
    const req = await builder.build({
      ...base,
      provider: 'openai',
      sessionMessages: [q1, a1, q2],
      attachments: [attach('img1', q1.id)]
    })
    expect(req.prompt).toBe('Can you optimize it?')
    expect(req.promptImages).toEqual([])
    expect(req.history.map((h) => h.role)).toEqual(['user', 'assistant'])
    expect(req.history[0]?.images.map((i) => i.attachmentId)).toEqual(['img1'])
    expect(req.history[1]?.text).toBe('The loop is off by one.')
    expect(req.attachmentId).toBe('img1')
  })

  it("uses each provider's own earlier answer after a Compare turn", async () => {
    const q1 = msg({ role: 'user', content: 'Explain' })
    const openai = msg({
      role: 'assistant',
      content: 'OPENAI says A',
      provider: 'openai',
      responseGroupId: 'g1'
    })
    const gemini = msg({
      role: 'assistant',
      content: 'GEMINI says B',
      provider: 'gemini',
      responseGroupId: 'g1'
    })
    const q2 = msg({ role: 'user', content: 'Go on' })
    const all = [q1, openai, gemini, q2]
    const forOpenai = await builder.build({
      ...base,
      provider: 'openai',
      sessionMessages: all,
      attachments: []
    })
    const forGemini = await builder.build({
      ...base,
      provider: 'gemini',
      sessionMessages: all,
      attachments: []
    })
    expect(forOpenai.history.map((h) => h.text)).toEqual(['Explain', 'OPENAI says A'])
    expect(forGemini.history.map((h) => h.text)).toEqual(['Explain', 'GEMINI says B'])
  })

  it("falls back to the other provider's answer when the requested one is missing", async () => {
    const q1 = msg({ role: 'user', content: 'Explain' })
    const gemini = msg({
      role: 'assistant',
      content: 'GEMINI says B',
      provider: 'gemini',
      responseGroupId: 'g1'
    })
    const q2 = msg({ role: 'user', content: 'Go on' })
    const req = await builder.build({
      ...base,
      provider: 'openai',
      sessionMessages: [q1, gemini, q2],
      attachments: []
    })
    expect(req.history[1]?.text).toBe('GEMINI says B')
  })

  it('merges back-to-back user turns left by a failed request', async () => {
    const q1 = msg({ role: 'user', content: 'first try' })
    const q2 = msg({ role: 'user', content: 'second try' })
    const req = await builder.build({
      ...base,
      provider: 'openai',
      sessionMessages: [q1, q2],
      attachments: []
    })
    expect(req.history).toHaveLength(1)
    expect(req.history[0]?.text).toBe('first try')
    expect(req.prompt).toBe('second try')
  })

  it('drops the oldest middle turns when over budget but keeps the original image turn and the newest turns', async () => {
    const q1 = msg({ role: 'user', content: 'orig question' })
    const turns: ChatMessage[] = [q1]
    for (let i = 0; i < 10; i++) {
      turns.push(
        msg({
          role: 'assistant',
          content: `answer-${i} ` + 'x'.repeat(400),
          provider: 'openai',
          responseGroupId: `g${i}`
        })
      )
      turns.push(msg({ role: 'user', content: `follow-${i} ` + 'y'.repeat(400) }))
    }
    const latest = msg({ role: 'user', content: 'latest question' })
    const req = await builder.build({
      ...base,
      provider: 'openai',
      sessionMessages: [...turns, latest],
      attachments: [attach('img1', q1.id)],
      tokenBudget: 600
    })
    const texts = req.history.map((h) => h.text)
    expect(texts[0]).toContain('orig question')
    expect(req.history[0]?.images).toHaveLength(1)
    expect(texts.some((t) => t.includes('follow-9'))).toBe(true) // newest kept
    expect(texts.some((t) => t.includes('answer-0'))).toBe(false) // oldest middle dropped
    expect(req.systemPrompt).toContain('left out to fit the context window')
    const used =
      req.history.reduce((sum, h) => sum + estimateTokens(h.text), 0) + estimateTokens(req.prompt)
    expect(used).toBeLessThan(900)
  })

  it('does not mention truncation when everything fits', async () => {
    const q1 = msg({ role: 'user', content: 'a' })
    const a1 = msg({ role: 'assistant', content: 'b', provider: 'openai', responseGroupId: 'g' })
    const q2 = msg({ role: 'user', content: 'c' })
    const req = await builder.build({
      ...base,
      provider: 'openai',
      sessionMessages: [q1, a1, q2],
      attachments: []
    })
    expect(req.systemPrompt).not.toContain('left out')
  })

  it('caps screenshots per request: the original plus the newest', async () => {
    const q1 = msg({ role: 'user', content: 'q1' })
    const a1 = msg({ role: 'assistant', content: 'a1', provider: 'openai', responseGroupId: 'g1' })
    const q2 = msg({ role: 'user', content: 'q2' })
    const a2 = msg({ role: 'assistant', content: 'a2', provider: 'openai', responseGroupId: 'g2' })
    const q3 = msg({ role: 'user', content: 'q3' })
    const a3 = msg({ role: 'assistant', content: 'a3', provider: 'openai', responseGroupId: 'g3' })
    const q4 = msg({ role: 'user', content: 'q4' })
    const req = await builder.build({
      ...base,
      provider: 'openai',
      sessionMessages: [q1, a1, q2, a2, q3, a3, q4],
      attachments: [
        attach('i1', q1.id),
        attach('i2', q2.id),
        attach('i3', q3.id),
        attach('i4', q4.id)
      ],
      maxImages: 3
    })
    const ids = [...req.history.flatMap((h) => h.images), ...req.promptImages].map(
      (i) => i.attachmentId
    )
    expect(ids).toEqual(['i1', 'i3', 'i4'])
  })

  it('continues without an image whose file is gone', async () => {
    const q1 = msg({ role: 'user', content: 'q1' })
    const a1 = msg({ role: 'assistant', content: 'a1', provider: 'openai', responseGroupId: 'g1' })
    const q2 = msg({ role: 'user', content: 'q2' })
    const req = await builder.build({
      ...base,
      provider: 'openai',
      sessionMessages: [q1, a1, q2],
      attachments: [attach('missing-1', q1.id)]
    })
    expect(req.history[0]?.images).toEqual([])
    expect(req.attachmentId).toBeNull()
  })

  it("tells the model to inspect the image, admit uncertainty and answer the user's question", async () => {
    const q = msg({ role: 'user', content: 'hi' })
    const req = await builder.build({
      ...base,
      provider: 'gemini',
      sessionMessages: [q],
      attachments: []
    })
    expect(req.systemPrompt).toMatch(/Inspect the screenshot carefully/)
    expect(req.systemPrompt).toMatch(/do not invent/i)
    expect(req.systemPrompt).toMatch(/primary instruction/)
  })

  it('refuses to build when the newest message is not a user question', async () => {
    const a = msg({ role: 'assistant', content: 'x' })
    await expect(
      builder.build({ ...base, provider: 'openai', sessionMessages: [a], attachments: [] })
    ).rejects.toThrow()
  })
})
