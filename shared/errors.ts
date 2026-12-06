import type { AppError, AppErrorCode, Provider } from './types'

/** An error whose message is already safe to show to the user. */
export class AppException extends Error {
  readonly code: AppErrorCode
  readonly provider?: Provider
  readonly retryable: boolean

  constructor(
    code: AppErrorCode,
    message: string,
    options: { provider?: Provider; retryable?: boolean } = {}
  ) {
    super(message)
    this.name = 'AppException'
    this.code = code
    if (options.provider) this.provider = options.provider
    this.retryable = options.retryable ?? false
  }

  toAppError(): AppError {
    return {
      code: this.code,
      message: this.message,
      ...(this.provider ? { provider: this.provider } : {}),
      retryable: this.retryable
    }
  }
}

export function isAppError(value: unknown): value is AppError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as AppError).code === 'string' &&
    typeof (value as AppError).message === 'string'
  )
}
