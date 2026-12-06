import { AppException } from '@shared/errors'

interface ErrorLike {
  name?: string
  message?: string
  code?: string | number | null
  status?: number | null
  statusCode?: string | number | null
  cause?: unknown
}

const NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EPIPE'
])

const AUTH_MESSAGES: Record<string, string> = {
  invalid_credentials: 'The email or password is incorrect.',
  email_not_confirmed:
    'Confirm your email address first. Check your inbox for the confirmation link.',
  user_already_exists: 'An account with this email already exists. Try signing in instead.',
  email_exists: 'An account with this email already exists. Try signing in instead.',
  weak_password: 'That password is too weak. Use a longer, less common password.',
  signup_disabled: 'New sign-ups are turned off for this project.',
  email_provider_disabled: 'Email sign-in is turned off for this project.',
  over_request_rate_limit: 'Too many attempts. Wait a moment and try again.',
  over_email_send_rate_limit: 'Too many emails were sent. Wait a few minutes and try again.',
  email_address_invalid: 'That email address is not accepted.',
  user_banned: 'This account has been disabled.',
  captcha_failed: 'The captcha check failed. Try again.'
}

function isNetworkFailure(error: ErrorLike): boolean {
  const code = typeof error.code === 'string' ? error.code : null
  const cause = error.cause as ErrorLike | undefined
  const causeCode = cause && typeof cause.code === 'string' ? cause.code : null
  if ((code && NETWORK_CODES.has(code)) || (causeCode && NETWORK_CODES.has(causeCode))) return true
  const text = `${error.name ?? ''} ${error.message ?? ''}`.toLowerCase()
  return /fetch failed|network|authretryablefetcherror|failed to fetch|socket|timed? ?out/.test(
    text
  )
}

/** Maps a failed sign-in, sign-up or sign-out to a message that is safe to show. */
export function authException(thrown: unknown): AppException {
  if (thrown instanceof AppException) return thrown
  const error = (typeof thrown === 'object' && thrown !== null ? thrown : {}) as ErrorLike
  const code = typeof error.code === 'string' ? error.code : ''
  if (isNetworkFailure(error)) {
    return new AppException(
      'CLOUD_UNAVAILABLE',
      'Could not reach Supabase. Check your internet connection.',
      {
        retryable: true
      }
    )
  }
  if (code === 'email_not_confirmed')
    return new AppException('EMAIL_NOT_CONFIRMED', AUTH_MESSAGES.email_not_confirmed as string)
  const message = AUTH_MESSAGES[code]
  if (message) return new AppException('AUTH_FAILED', message)
  return new AppException('AUTH_FAILED', 'Sign-in failed. Check your details and try again.')
}

/** Maps a failed database or storage call to a message that is safe to show. */
export function cloudException(
  thrown: unknown,
  fallback = 'Your data could not be loaded or saved.'
): AppException {
  if (thrown instanceof AppException) return thrown
  const error = (typeof thrown === 'object' && thrown !== null ? thrown : {}) as ErrorLike
  if (isNetworkFailure(error)) {
    return new AppException(
      'CLOUD_UNAVAILABLE',
      'Could not reach Supabase. Check your internet connection.',
      {
        retryable: true
      }
    )
  }
  const code = String(error.code ?? '')
  const status = Number(error.status ?? error.statusCode ?? 0)
  // 401 and PGRST301/303 mean the JWT is missing, invalid or expired.
  if (status === 401 || code === 'PGRST301' || code === 'PGRST303') {
    return new AppException('AUTH_REQUIRED', 'Your session has expired. Sign in again.')
  }
  // 42501 is Row Level Security refusing the operation.
  if (code === '42501') return new AppException('DATABASE', 'You do not have access to that data.')
  return new AppException('DATABASE', fallback)
}

/** Unwraps a supabase-js `{ data, error }` result, throwing a safe exception on failure. */
export function unwrap<T>(result: { data: T | null; error: unknown }, fallback?: string): T {
  if (result.error) throw cloudException(result.error, fallback)
  return result.data as T
}
