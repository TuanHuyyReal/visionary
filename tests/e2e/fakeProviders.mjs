import { createServer } from 'node:http'

export const OPENAI_KEY = 'sk-e2e-openai-key-1234567890'
export const GEMINI_KEY = 'AIzaE2E-gemini-key-1234567890'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function answerFor(provider, prompt, images) {
  const lines = [
    `Answer from ${provider}.`,
    `Images in request: ${images.total} (earlier turns ${images.history}, latest ${images.latest}).`
  ]
  if (/code/i.test(prompt))
    lines.push('', '```ts', 'const doubled = items.map((x) => x * 2)', '```')
  if (/slow/i.test(prompt)) lines.push(Array.from({ length: 40 }, (_, i) => `word${i}`).join(' '))
  return lines.join('\n')
}

const words = (text) => text.split(/(?<=\s)/)

/** Fake OpenAI (Responses API, SSE) and Gemini (streamGenerateContent, SSE) servers. */
export async function startFakeProviders() {
  const requests = { openai: [], gemini: [], openaiModels: [], geminiModels: [] }

  const readBody = async (req) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    return Buffer.concat(chunks).toString('utf8')
  }

  const openai = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const json = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.headers.authorization !== `Bearer ${OPENAI_KEY}`) {
      return json(401, {
        error: {
          message: 'Incorrect API key provided',
          type: 'invalid_request_error',
          code: 'invalid_api_key'
        }
      })
    }
    const model = /^\/v1\/models\/(.+)$/.exec(url.pathname)
    if (req.method === 'GET' && model) {
      requests.openaiModels.push(model[1])
      return model[1].includes('bad')
        ? json(404, {
            error: {
              message: `The model \`${model[1]}\` does not exist`,
              type: 'invalid_request_error',
              code: 'model_not_found'
            }
          })
        : json(200, { id: model[1], object: 'model' })
    }
    if (req.method === 'POST' && url.pathname === '/v1/responses') {
      const body = JSON.parse(await readBody(req))
      requests.openai.push(body)
      const items = body.input
      const last = items[items.length - 1]
      const text =
        (Array.isArray(last.content)
          ? last.content.find((c) => c.type === 'input_text')?.text
          : last.content) ?? ''
      const count = (item) =>
        Array.isArray(item.content)
          ? item.content.filter((c) => c.type === 'input_image').length
          : 0
      const images = {
        latest: count(last),
        history: items.slice(0, -1).reduce((n, i) => n + count(i), 0)
      }
      images.total = images.latest + images.history
      if (/fail-openai/i.test(text))
        return json(429, {
          error: {
            message: 'Rate limit reached for requests',
            type: 'requests',
            code: 'rate_limit_exceeded'
          }
        })

      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      send({
        type: 'response.created',
        sequence_number: 0,
        response: { id: 'resp_e2e', status: 'in_progress' }
      })
      const delay = /slow/i.test(text) ? 250 : 8
      let n = 1
      for (const piece of words(answerFor('OpenAI', text, images))) {
        if (res.destroyed) return
        send({
          type: 'response.output_text.delta',
          sequence_number: n++,
          item_id: 'msg',
          output_index: 0,
          content_index: 0,
          delta: piece
        })
        await sleep(delay)
      }
      send({
        type: 'response.completed',
        sequence_number: n,
        response: {
          id: 'resp_e2e',
          status: 'completed',
          usage: { input_tokens: 12, output_tokens: 7, total_tokens: 19 },
          output: []
        }
      })
      return res.end()
    }
    return json(404, { error: { message: `no route ${url.pathname}` } })
  })

  const gemini = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const json = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.headers['x-goog-api-key'] !== GEMINI_KEY) {
      return json(400, {
        error: {
          code: 400,
          message: 'API key not valid. Please pass a valid API key.',
          status: 'INVALID_ARGUMENT'
        }
      })
    }
    const stream = /^\/v1(?:beta)?\/models\/([^:/]+):streamGenerateContent$/.exec(url.pathname)
    const model = /^\/v1(?:beta)?\/models\/([^:/]+)$/.exec(url.pathname)
    if (req.method === 'GET' && model) {
      requests.geminiModels.push(model[1])
      return model[1].includes('bad')
        ? json(404, {
            error: { code: 404, message: `models/${model[1]} is not found`, status: 'NOT_FOUND' }
          })
        : json(200, { name: `models/${model[1]}`, displayName: model[1] })
    }
    if (req.method === 'POST' && stream) {
      const body = JSON.parse(await readBody(req))
      requests.gemini.push({ model: stream[1], ...body })
      const contents = body.contents
      const last = contents[contents.length - 1]
      const text = last.parts.find((p) => p.text)?.text ?? ''
      const count = (c) => c.parts.filter((p) => p.inlineData).length
      const images = {
        latest: count(last),
        history: contents.slice(0, -1).reduce((n, c) => n + count(c), 0)
      }
      images.total = images.latest + images.history

      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      const pieces = words(answerFor('Gemini', text, images))
      for (let i = 0; i < pieces.length; i++) {
        if (res.destroyed) return
        const isLast = i === pieces.length - 1
        const chunk = {
          candidates: [
            {
              content: { role: 'model', parts: [{ text: pieces[i] }] },
              index: 0,
              ...(isLast ? { finishReason: 'STOP' } : {})
            }
          ]
        }
        if (isLast)
          chunk.usageMetadata = {
            promptTokenCount: 21,
            candidatesTokenCount: 9,
            totalTokenCount: 30
          }
        res.write(`data: ${JSON.stringify(chunk)}\n\n`)
        await sleep(8)
      }
      return res.end()
    }
    return json(404, { error: { code: 404, message: `no route ${url.pathname}` } })
  })

  const listen = (server) =>
    new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
  const [openaiPort, geminiPort] = await Promise.all([listen(openai), listen(gemini)])
  return {
    requests,
    env: {
      OPENAI_BASE_URL: `http://127.0.0.1:${openaiPort}/v1`,
      GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${geminiPort}`
    },
    close: () =>
      Promise.all([new Promise((r) => openai.close(r)), new Promise((r) => gemini.close(r))])
  }
}
