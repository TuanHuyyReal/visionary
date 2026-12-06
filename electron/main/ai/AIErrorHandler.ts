import type { AppError, AppErrorCode, Provider } from '@shared/types'
import { AppException } from '@shared/errors'
import { PROVIDER_LABELS } from '@shared/constants'

const RETRYABLE: ReadonlySet<AppErrorCode> = new Set([
  'NETWORK',
  'TIMEOUT',
  'RATE_LIMIT',
  'SERVER_ERROR'
])

export function isRetryableCode(code: AppErrorCode): boolean {
  return RETRYABLE.has(code)
}

interface ErrorLike {
  name?: string
  message?: string
  status?: number | null
  code?: string | number | null
  cause?: unknown
}

function messageFor(code: AppErrorCode, label: string): string {
  switch (code) {
    case 'INVALID_API_KEY':
      return `${label} rejected the API key. Check it in Settings, then try again.`
    case 'RATE_LIMIT':
      return `${label} is receiving too many requests right now. Wait a moment and try again.`
    case 'QUOTA_EXCEEDED':
      return `Your ${label} quota or billing limit has been reached. Check your ${label} account.`
    case 'NETWORK':
      return `Could not reach ${label}. Check your internet connection and try again.`
    case 'TIMEOUT':
      return `${label} took too long to respond. Try again.`
    case 'MODEL_UNSUPPORTED':
      return `${label} does not recognise this model, or your key cannot use it. Change the model in Settings.`
    case 'IMAGE_UNSUPPORTED':
      return `This ${label} model could not accept the screenshot. Choose a model with image input in Settings.`
    case 'INVALID_REQUEST':
      return `${label} could not process this request. Try rephrasing your question.`
    case 'SERVER_ERROR':
      return `${label} is having problems on its side. Try again shortly.`
    case 'CANCELLED':
      return 'The request was stopped.'
    default:
      return `Something went wrong while contacting ${label}. Try again.`
  }
}

const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'ECONNABORTED',
  'EPIPE'
])

function networkCodeOf(error: ErrorLike): string | null {
  const direct = typeof error.code === 'string' ? error.code : null
  if (direct && NETWORK_CODES.has(direct)) return direct
  const cause = error.cause as ErrorLike | undefined
  if (cause && typeof cause.code === 'string' && NETWORK_CODES.has(cause.code)) return cause.code
  return null
}

/**
 * Converts anything thrown by a provider SDK into a user-safe {@link AppError}.
 * Detection is by shape (status, code, name, message) so it works across SDK versions and never
 * forwards raw provider payloads to the interface.
 */
export function normalizeProviderError(provider: Provider, thrown: unknown): AppError {
  if (thrown instanceof AppException) return thrown.toAppError()

  const label = PROVIDER_LABELS[provider]
  const error = (
    typeof thrown === 'object' && thrown !== null ? thrown : { message: String(thrown) }
  ) as ErrorLike
  const name = error.name ?? ''
  const text =
    `${error.message ?? ''} ${typeof error.code === 'string' ? error.code : ''}`.toLowerCase()
  const status = typeof error.status === 'number' ? error.status : null

  const make = (code: AppErrorCode): AppError => ({
    code,
    message: messageFor(code, label),
    provider,
    retryable: isRetryableCode(code)
  })

  if (name === 'AbortError' || name === 'APIUserAbortError' || text.includes('user aborted'))
    return make('CANCELLED')
  if (name === 'APIConnectionTimeoutError' || /timed? ?out|timeout/.test(text))
    return make('TIMEOUT')

  if (status === null) {
    if (
      name === 'APIConnectionError' ||
      networkCodeOf(error) ||
      /fetch failed|network|socket|econn/.test(text)
    ) {
      return make('NETWORK')
    }
    if (/insufficient_quota|quota/.test(text)) return make('QUOTA_EXCEEDED')
    if (/invalid_api_key|api key/.test(text)) return make('INVALID_API_KEY')
    return make('UNKNOWN')
  }

  if (status === 401 || status === 403) return make('INVALID_API_KEY')
  if (status === 429) {
    return /insufficient_quota|quota|billing|exceeded your current|resource_exhausted/.test(text)
      ? make('QUOTA_EXCEEDED')
      : make('RATE_LIMIT')
  }
  if (status === 404) return make('MODEL_UNSUPPORTED')
  if (status === 408) return make('TIMEOUT')
  if (status >= 500) return make('SERVER_ERROR')
  if (status === 400 || status === 422) {
    if (/api key|api_key|invalid_api_key/.test(text)) return make('INVALID_API_KEY')
    if (/image|vision|modalit|mime|inline_data|multimodal/.test(text))
      return make('IMAGE_UNSUPPORTED')
    if (/model/.test(text)) return make('MODEL_UNSUPPORTED')
    return make('INVALID_REQUEST')
  }
  return make('UNKNOWN')
}
