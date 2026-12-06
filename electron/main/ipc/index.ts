import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { type z } from 'zod'
import { AppException } from '@shared/errors'
import type { AppError, IpcResult, WindowKind } from '@shared/types'
import type { Logger } from '../logging/Logger'
import type { ValidationService } from '../security/ValidationService'

export interface HandlerContext {
  event: IpcMainInvokeEvent
  sender: WebContents
  kind: WindowKind
}

export interface Ipc {
  handle<S extends z.ZodType, R>(
    channel: string,
    schema: S,
    handler: (payload: z.infer<S>, context: HandlerContext) => Promise<R> | R
  ): void
}

/** Converts anything thrown in a handler to an error that is safe to hand to the renderer. */
export function toAppError(thrown: unknown, logger: Logger, channel: string): AppError {
  if (thrown instanceof AppException) return thrown.toAppError()
  logger.error(`Unhandled error in ${channel}`, thrown)
  return { code: 'UNKNOWN', message: 'Something went wrong. Try again.' }
}

/**
 * The only way IPC handlers are registered. Each one is checked (sender, channel access, schema)
 * before it runs, and always answers with an IpcResult, never a thrown error.
 */
export function createIpc(validation: ValidationService, logger: Logger): Ipc {
  return {
    handle(channel, schema, handler) {
      ipcMain.handle(channel, async (event, payload): Promise<IpcResult<unknown>> => {
        try {
          const kind = validation.assertSender(validation.senderOf(event), channel)
          const data = validation.parse(schema, payload)
          const result = await handler(data, { event, sender: event.sender, kind })
          return { ok: true, data: result === undefined ? undefined : result }
        } catch (thrown) {
          return { ok: false, error: toAppError(thrown, logger, channel) }
        }
      })
    }
  }
}
