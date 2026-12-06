import type {
  AppInfo,
  AuthState,
  AppNotice,
  AppSettings,
  AttachmentPreview,
  IpcResult,
  OverlayFrame,
  Provider,
  SelectionRect,
  SendRequest,
  SendResult,
  SignUpResult,
  Session,
  SessionDetail,
  SettingsState,
  StorageStats,
  StreamEvent
} from './index'

export type Unsubscribe = () => void

/** The complete surface that the preload script exposes to renderer windows. */
export interface VisionaryApi {
  app: {
    getInfo(): Promise<IpcResult<AppInfo>>
  }
  auth: {
    getState(): Promise<IpcResult<AuthState>>
    signIn(email: string, password: string): Promise<IpcResult<AuthState>>
    signUp(email: string, password: string): Promise<IpcResult<SignUpResult>>
    signOut(): Promise<IpcResult<AuthState>>
    onChanged(listener: (state: AuthState) => void): Unsubscribe
  }
  window: {
    minimize(): Promise<IpcResult<void>>
    hide(): Promise<IpcResult<void>>
    openSettings(): Promise<IpcResult<void>>
    onShown(listener: () => void): Unsubscribe
  }
  capture: {
    /** Start a capture. With a session ID the screenshot is attached to that conversation. */
    start(sessionId?: string): Promise<IpcResult<void>>
    getPending(): Promise<IpcResult<AttachmentPreview | null>>
    discard(attachmentId: string): Promise<IpcResult<void>>
    /** The screenshot as a data URL: a downscaled preview, or the full processed image. */
    getImage(attachmentId: string, variant: 'preview' | 'full'): Promise<IpcResult<string>>
    onAttachment(listener: (attachment: AttachmentPreview) => void): Unsubscribe
  }
  overlay: {
    getFrame(): Promise<IpcResult<OverlayFrame>>
    ready(): Promise<IpcResult<void>>
    submit(selection: SelectionRect): Promise<IpcResult<void>>
    cancel(): Promise<IpcResult<void>>
  }
  ai: {
    send(request: SendRequest): Promise<IpcResult<SendResult>>
    cancel(target: { requestId?: string; sessionId?: string }): Promise<IpcResult<void>>
    onStream(listener: (event: StreamEvent) => void): Unsubscribe
  }
  sessions: {
    list(): Promise<IpcResult<Session[]>>
    /** Opens a new empty conversation. It is stored in the cloud only once a question is sent. */
    create(): Promise<IpcResult<Session>>
    get(id: string): Promise<IpcResult<SessionDetail>>
    remove(id: string): Promise<IpcResult<void>>
  }
  settings: {
    get(): Promise<IpcResult<SettingsState>>
    update(patch: Partial<AppSettings>): Promise<IpcResult<SettingsState>>
    saveKey(provider: Provider, apiKey: string): Promise<IpcResult<SettingsState>>
    deleteKey(provider: Provider): Promise<IpcResult<SettingsState>>
    testKey(provider: Provider, model?: string): Promise<IpcResult<{ model: string }>>
    onChanged(listener: (state: SettingsState) => void): Unsubscribe
  }
  storage: {
    getStats(): Promise<IpcResult<StorageStats>>
    deleteScreenshots(): Promise<IpcResult<StorageStats>>
    clearHistory(): Promise<IpcResult<StorageStats>>
  }
  onNotice(listener: (notice: AppNotice) => void): Unsubscribe
}
