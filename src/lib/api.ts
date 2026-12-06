import type { AppError, IpcResult } from '@shared/types'
import type { VisionaryApi } from '@shared/types/api'

/** An error returned by the main process, carrying its stable code. */
export class AppErrorException extends Error {
  readonly code: AppError['code']
  readonly provider: AppError['provider']
  readonly retryable: boolean

  constructor(error: AppError) {
    super(error.message)
    this.name = 'AppErrorException'
    this.code = error.code
    this.provider = error.provider
    this.retryable = error.retryable ?? false
  }
}

/** The preload API with every `IpcResult` unwrapped: success returns data, failure throws. */
export type Api = Unwrapped<VisionaryApi>
type Unwrapped<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => Promise<IpcResult<infer R>>
    ? (...args: A) => Promise<R>
    : T[K] extends (...args: never[]) => unknown
      ? T[K]
      : T[K] extends object
        ? Unwrapped<T[K]>
        : T[K]
}

function unwrap(result: IpcResult<unknown>): unknown {
  if (result && typeof result === 'object' && 'ok' in result) {
    if (result.ok) return result.data
    throw new AppErrorException(result.error)
  }
  return result
}

type Callable = (...args: unknown[]) => unknown

/**
 * Resolves `window.visionary` at call time (so tests can stub it) and unwraps results. Event
 * subscriptions (`onXyz`) are passed straight through because they return an unsubscribe function.
 */
function lazyApi(path: string[] = []): unknown {
  return new Proxy(function placeholder() {}, {
    get: (_target, prop) => (typeof prop === 'string' ? lazyApi([...path, prop]) : undefined),
    apply: (_target, _this, args: unknown[]) => {
      const root = (window as unknown as { visionary: Record<string, unknown> }).visionary
      const parent = path
        .slice(0, -1)
        .reduce<Record<string, unknown>>((node, key) => node[key] as Record<string, unknown>, root)
      const name = path[path.length - 1] as string
      const result = (parent[name] as Callable).apply(parent, args)
      return name.startsWith('on')
        ? result
        : Promise.resolve(result).then((r) => unwrap(r as IpcResult<unknown>))
    }
  })
}

export const api = lazyApi() as Api

/** A message that is safe to show for anything thrown while calling the API. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.'
}
