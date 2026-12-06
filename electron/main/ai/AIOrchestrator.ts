import { randomUUID } from 'node:crypto'
import type {
  AppError,
  ChatMessage,
  Provider,
  SendRequest,
  SendResult,
  Session,
  StartedRequest,
  StreamEvent,
  StreamIdentity
} from '@shared/types'
import { AppException } from '@shared/errors'
import { AI_CONFIG, PROVIDER_LABELS } from '@shared/constants'
import type { AttachmentService } from '../capture/AttachmentService'
import type { AttachmentStore, MessageStore, SessionStore } from '../database/types'
import type { Logger } from '../logging/Logger'
import type { SettingsService } from '../settings/SettingsService'
import { SessionService } from '../session/SessionService'
import { isRetryableCode, normalizeProviderError } from './AIErrorHandler'
import type { PromptBuilder } from './PromptBuilder'
import type { AIProvider, VisionResponse } from './types'

export type Emit = (event: StreamEvent) => void

export interface OrchestratorDeps {
  providers: Record<Provider, AIProvider>
  sessions: SessionStore
  messages: MessageStore
  attachments: AttachmentStore
  attachmentService: Pick<AttachmentService, 'readImage' | 'getPending' | 'commit'>
  drafts: Pick<SessionService, 'isDraft' | 'consumeDraft'>
  settings: Pick<SettingsService, 'get'>
  hasKey: (provider: Provider) => boolean
  promptBuilder: PromptBuilder
  logger: Logger
  /** Replaceable in tests so retries do not wait. */
  sleep?: (ms: number) => Promise<void>
  idleTimeoutMs?: number
  maxRetries?: number
}

interface RunState {
  sessionId: string
  provider: Provider
  cancelled: boolean
  /** Set when the conversation is being deleted: whatever was streamed must not be saved. */
  discard: boolean
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Runs question/answer turns against one provider or both. Each provider streams independently, so a
 * failure in one never hides the other's answer. All stream state is keyed by request ID.
 */
export class AIOrchestrator {
  private readonly active = new Map<string, RunState>()

  constructor(private readonly deps: OrchestratorDeps) {}

  /**
   * Stores the question (creating the conversation on its first question), attaches a pending
   * screenshot, and starts one stream per provider. Resolves as soon as the streams are started;
   * progress arrives through `emit`.
   */
  async send(request: SendRequest, emit: Emit): Promise<SendResult> {
    const { sessions, messages, attachmentService, drafts } = this.deps

    if (this.hasActiveRequests(request.sessionId)) {
      throw new AppException(
        'INVALID_REQUEST',
        'Wait for the current answer to finish, or stop it first.'
      )
    }

    // A screenshot may only be sent into the conversation it was captured for.
    if (request.attachmentId) {
      const pending = attachmentService.getPending(request.attachmentId)
      if (!pending || pending.sessionId !== request.sessionId) {
        throw new AppException(
          'ATTACHMENT_NOT_FOUND',
          'That screenshot is no longer available. Capture it again.'
        )
      }
    }

    let session: Session | null = await sessions.get(request.sessionId)
    let createdSession = false
    if (!session) {
      if (!drafts.isDraft(request.sessionId)) {
        throw new AppException('SESSION_NOT_FOUND', 'That conversation no longer exists.')
      }
      session = await sessions.create({
        id: request.sessionId,
        title: SessionService.titleFrom(request.prompt)
      })
      createdSession = true
    }

    const userMessage = await messages.insert({
      id: randomUUID(),
      sessionId: session.id,
      role: 'user',
      content: request.prompt,
      provider: null,
      model: null,
      responseGroupId: null,
      inputTokens: null,
      outputTokens: null
    })

    if (request.attachmentId) {
      try {
        await attachmentService.commit(request.attachmentId, session.id, userMessage.id)
      } catch (error) {
        // Without its screenshot the question would be misleading. Undo it.
        await messages.delete(userMessage.id).catch(() => undefined)
        if (createdSession) await sessions.delete(session.id).catch(() => undefined)
        throw error
      }
    }

    // Only now is the conversation real. A failure above leaves the draft usable for a retry.
    if (createdSession) drafts.consumeDraft(session.id)

    const settings = this.deps.settings.get()
    const providers: Provider[] = request.mode === 'compare' ? ['openai', 'gemini'] : [request.mode]
    const responseGroupId = randomUUID()
    const started: StartedRequest[] = providers.map((provider) => ({
      requestId: randomUUID(),
      provider,
      model: provider === 'openai' ? settings.openaiModel : settings.geminiModel
    }))

    for (const run of started) {
      this.active.set(run.requestId, {
        sessionId: session.id,
        provider: run.provider,
        cancelled: false,
        discard: false
      })
      const identity: StreamIdentity = { ...run, sessionId: session.id, responseGroupId }
      // Detached on purpose: run() reports every outcome through emit and never rejects.
      void this.run(identity, emit)
    }

    return { userMessage, responseGroupId, requests: started }
  }

  cancel(
    target: { requestId?: string | undefined; sessionId?: string | undefined },
    options: { discard?: boolean } = {}
  ): void {
    for (const [requestId, state] of this.active) {
      if (
        target.requestId === requestId ||
        (target.sessionId && target.sessionId === state.sessionId)
      ) {
        state.cancelled = true
        state.discard = options.discard ?? false
        this.deps.providers[state.provider].cancel(requestId)
      }
    }
  }

  /** Stops everything, for example on sign-out. Nothing that was streaming is saved. */
  cancelAll(): void {
    for (const [requestId] of this.active) this.cancel({ requestId }, { discard: true })
  }

  hasActiveRequests(sessionId: string): boolean {
    for (const state of this.active.values()) if (state.sessionId === sessionId) return true
    return false
  }

  private async run(identity: StreamIdentity, emit: Emit): Promise<void> {
    const { requestId, provider } = identity
    const state = this.active.get(requestId)
    if (!state) return
    let text = ''
    emit({ type: 'start', ...identity })

    try {
      const response = await this.streamWithRetry(identity, state, (chunk) => {
        text += chunk
        emit({ type: 'chunk', text: chunk, ...identity })
      })
      if (state.discard) {
        emit({ type: 'cancelled', message: null, ...identity })
        return
      }
      const saved = await this.persistAnswer(identity, response.content || text, response)
      emit({ type: 'done', message: saved.message, saved: saved.ok, ...identity })
    } catch (thrown) {
      const error =
        thrown instanceof AppException
          ? thrown.toAppError()
          : normalizeProviderError(provider, thrown)
      if (state.cancelled || error.code === 'CANCELLED') {
        const partial =
          text.trim() && !state.discard
            ? (await this.persistAnswer(identity, text, null)).message
            : null
        emit({ type: 'cancelled', message: partial, ...identity })
      } else {
        this.deps.logger.warn(`${PROVIDER_LABELS[provider]} request failed (${error.code})`, thrown)
        emit({ type: 'error', error, ...identity })
      }
    } finally {
      this.active.delete(requestId)
    }
  }

  private async streamWithRetry(
    identity: StreamIdentity,
    state: RunState,
    onChunk: (text: string) => void
  ): Promise<VisionResponse> {
    const { requestId, provider, model, sessionId } = identity
    const impl = this.deps.providers[provider]
    const maxRetries = this.deps.maxRetries ?? AI_CONFIG.maxRetries
    const idleMs = this.deps.idleTimeoutMs ?? AI_CONFIG.idleTimeoutMs
    const sleep = this.deps.sleep ?? defaultSleep

    if (!this.deps.hasKey(provider)) {
      throw new AppException(
        'PROVIDER_NOT_CONFIGURED',
        `Add your ${PROVIDER_LABELS[provider]} API key in Settings to use ${PROVIDER_LABELS[provider]}.`,
        { provider }
      )
    }

    const [sessionMessages, attachments] = await Promise.all([
      this.deps.messages.listBySession(sessionId),
      this.deps.attachments.listBySession(sessionId)
    ])
    const vision = await this.deps.promptBuilder.build({
      requestId,
      provider,
      model,
      sessionMessages,
      attachments,
      loadImage: (id) => this.deps.attachmentService.readImage(id)
    })

    let emitted = false
    for (let attempt = 0; ; attempt++) {
      // A stop requested while the request was still being prepared has nothing to abort yet, so
      // check before handing control to the provider. The check and the provider's own
      // registration of its abort controller happen in the same synchronous step.
      if (state.cancelled)
        throw new AppException('CANCELLED', 'The request was stopped.', { provider })
      let timedOut = false
      let timer: ReturnType<typeof setTimeout> | null = null
      const arm = () => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
          timedOut = true
          impl.cancel(requestId)
        }, idleMs)
      }
      arm()
      try {
        return await impl.stream(vision, {
          onChunk: (chunk) => {
            emitted = true
            arm()
            onChunk(chunk)
          }
        })
      } catch (thrown) {
        const error: AppError = timedOut
          ? normalizeProviderError(provider, { name: 'APIConnectionTimeoutError' })
          : thrown instanceof AppException
            ? thrown.toAppError()
            : normalizeProviderError(provider, thrown)
        const retry =
          !state.cancelled && isRetryableCode(error.code) && !emitted && attempt < maxRetries
        if (!retry)
          throw new AppException(error.code, error.message, {
            provider,
            retryable: error.retryable ?? false
          })
        this.deps.logger.info(
          `Retrying ${provider} request (${error.code}), attempt ${attempt + 1}`
        )
        await sleep(AI_CONFIG.retryBaseDelayMs * 2 ** attempt)
        if (state.cancelled)
          throw new AppException('CANCELLED', 'The request was stopped.', { provider })
      } finally {
        if (timer) clearTimeout(timer)
      }
    }
  }

  /**
   * Saves an assistant answer. If the account cannot be reached the answer is still returned (with
   * the ID it would have had) so the user keeps what they just read; `ok` tells the caller it was
   * not stored.
   */
  private async persistAnswer(
    identity: StreamIdentity,
    content: string,
    response: VisionResponse | null
  ): Promise<{ message: ChatMessage; ok: boolean }> {
    const draft = {
      id: randomUUID(),
      sessionId: identity.sessionId,
      role: 'assistant' as const,
      content,
      provider: identity.provider,
      model: identity.model,
      responseGroupId: identity.responseGroupId,
      inputTokens: response?.usage.inputTokens ?? null,
      outputTokens: response?.usage.outputTokens ?? null
    }
    try {
      return { message: await this.deps.messages.insert(draft), ok: true }
    } catch (error) {
      this.deps.logger.warn('Could not save an assistant answer', error)
      return { message: { ...draft, createdAt: Date.now() }, ok: false }
    }
  }
}
