import { describe, expect, it } from 'vitest'
import { AppException } from '@shared/errors'
import { normalizeProviderError } from '../../electron/main/ai/AIErrorHandler'
import { ProviderStreamError } from '../../electron/main/ai/types'

const http = (status: number, message: string, code?: string) =>
  Object.assign(new Error(message), { status, code })

describe('normalizeProviderError', () => {
  const cases: Array<[string, unknown, string, boolean]> = [
    [
      'OpenAI 401',
      http(401, 'Incorrect API key provided: sk-abc', 'invalid_api_key'),
      'INVALID_API_KEY',
      false
    ],
    [
      'Gemini 400 bad key',
      http(400, 'API key not valid. Please pass a valid API key.'),
      'INVALID_API_KEY',
      false
    ],
    ['403 forbidden', http(403, 'forbidden'), 'INVALID_API_KEY', false],
    ['429 rate limit', http(429, 'Rate limit reached for requests'), 'RATE_LIMIT', true],
    [
      '429 insufficient quota',
      http(429, 'You exceeded your current quota', 'insufficient_quota'),
      'QUOTA_EXCEEDED',
      false
    ],
    [
      'Gemini RESOURCE_EXHAUSTED',
      http(429, 'RESOURCE_EXHAUSTED: quota exceeded for metric'),
      'QUOTA_EXCEEDED',
      false
    ],
    ['404 model', http(404, 'The model `gpt-9` does not exist'), 'MODEL_UNSUPPORTED', false],
    [
      '400 image',
      http(400, 'Invalid image data: unsupported mime type'),
      'IMAGE_UNSUPPORTED',
      false
    ],
    [
      '400 model',
      http(400, 'This model does not support the requested feature'),
      'MODEL_UNSUPPORTED',
      false
    ],
    ['400 generic', http(400, 'Bad things'), 'INVALID_REQUEST', false],
    ['500', http(500, 'Internal error'), 'SERVER_ERROR', true],
    ['503', http(503, 'Service unavailable'), 'SERVER_ERROR', true],
    [
      'fetch failed',
      Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }),
      'NETWORK',
      true
    ],
    [
      'APIConnectionError',
      Object.assign(new Error('Connection error.'), { name: 'APIConnectionError' }),
      'NETWORK',
      true
    ],
    [
      'timeout',
      Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' }),
      'TIMEOUT',
      true
    ],
    ['abort', Object.assign(new Error('aborted'), { name: 'AbortError' }), 'CANCELLED', false],
    ['unknown', new Error('???'), 'UNKNOWN', false]
  ]

  it.each(cases)('%s -> %s', (_name, input, code, retryable) => {
    const result = normalizeProviderError('openai', input)
    expect(result.code).toBe(code)
    expect(result.retryable).toBe(retryable)
    expect(result.provider).toBe('openai')
  })

  it('handles failed stream events carried as ProviderStreamError', () => {
    expect(
      normalizeProviderError('openai', new ProviderStreamError('x', 'insufficient_quota')).code
    ).toBe('QUOTA_EXCEEDED')
    expect(
      normalizeProviderError(
        'gemini',
        new ProviderStreamError('Gemini blocked this request', 'SAFETY', 400)
      ).code
    ).toBe('INVALID_REQUEST')
  })

  it('passes AppException through untouched', () => {
    const own = new AppException('PROVIDER_NOT_CONFIGURED', 'Add a key', { provider: 'gemini' })
    expect(normalizeProviderError('gemini', own)).toMatchObject({
      code: 'PROVIDER_NOT_CONFIGURED',
      provider: 'gemini'
    })
  })

  it('never leaks keys, stack traces or raw provider payloads into the message', () => {
    const leaky = http(
      401,
      'Incorrect API key provided: sk-live-SECRETSECRETSECRET. {"error":{"type":"x"}}',
      'invalid_api_key'
    )
    const { message } = normalizeProviderError('openai', leaky)
    expect(message).not.toMatch(/sk-live|SECRET|\{|"error"|at .*\.ts/)
    expect(message).toMatch(/OpenAI/)
  })

  it('labels messages with the provider that failed', () => {
    expect(normalizeProviderError('gemini', http(429, 'slow down')).message).toMatch(/Gemini/)
  })
})
