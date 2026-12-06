import type { IpcMainInvokeEvent } from 'electron'
import { type z } from 'zod'
import { CHANNEL_ACCESS } from '@shared/ipc'
import { AppException } from '@shared/errors'
import type { WindowKind } from '@shared/types'

export interface SenderInfo {
  webContentsId: number
  frameUrl: string | null
  isMainFrame: boolean
}

/**
 * Gatekeeper for every IPC call. A message is accepted only if it comes from the main frame of one
 * of our own windows, that window kind is allowed to use the channel, and the payload matches the
 * channel's schema. Anything else is rejected before any handler runs.
 */
export class ValidationService {
  constructor(
    private readonly resolveKind: (webContentsId: number) => WindowKind | null,
    private readonly trustedPrefixes: string[]
  ) {}

  senderOf(event: IpcMainInvokeEvent): SenderInfo {
    return {
      webContentsId: event.sender.id,
      frameUrl: event.senderFrame?.url ?? null,
      isMainFrame: event.senderFrame !== null && event.senderFrame === event.sender.mainFrame
    }
  }

  assertSender(sender: SenderInfo, channel: string): WindowKind {
    const kind = this.resolveKind(sender.webContentsId)
    const allowed = CHANNEL_ACCESS[channel]
    const trusted =
      sender.isMainFrame &&
      sender.frameUrl !== null &&
      this.trustedPrefixes.some((prefix) => sender.frameUrl?.startsWith(prefix))
    if (!kind || !allowed || !trusted || !allowed.includes(kind)) {
      throw new AppException('IPC_FORBIDDEN', 'That action is not allowed from this window.')
    }
    return kind
  }

  parse<S extends z.ZodType>(schema: S, payload: unknown): z.infer<S> {
    const result = schema.safeParse(payload)
    if (!result.success) {
      throw new AppException(
        'IPC_VALIDATION',
        result.error.issues[0]?.message ?? 'The request was invalid.'
      )
    }
    return result.data
  }
}
