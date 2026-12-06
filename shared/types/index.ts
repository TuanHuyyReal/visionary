export type Provider = 'openai' | 'gemini'
export type ProviderMode = Provider | 'compare'
export type ThemePreference = 'dark' | 'light' | 'system'
export type WindowKind = 'floating' | 'capture' | 'settings'

export interface AppSettings {
  theme: ThemePreference
  defaultMode: ProviderMode
  openaiModel: string
  geminiModel: string
  captureShortcut: string
  toggleShortcut: string
  launchAtLogin: boolean
  saveScreenshotHistory: boolean
  /** Upload sent screenshots to the user's private Supabase Storage folder. Requires saveScreenshotHistory. */
  syncScreenshotsToCloud: boolean
  /** Days to keep conversations. 0 keeps everything. */
  retentionDays: number
}

export interface ProviderStatus {
  openai: boolean
  gemini: boolean
  /** False when the operating system cannot encrypt secrets, in which case keys cannot be saved. */
  secureStorageAvailable: boolean
}

export interface ShortcutState {
  accelerator: string
  registered: boolean
  error?: string
}

export interface ShortcutStatus {
  capture: ShortcutState
  toggle: ShortcutState
}

export interface AuthUser {
  id: string
  email: string
}

export interface AuthState {
  /** False when the build has no Supabase URL and anon key, in which case sign-in is impossible. */
  configured: boolean
  user: AuthUser | null
}

export interface SignUpResult {
  /** Supabase projects that require email confirmation return no session until the link is opened. */
  status: 'signed_in' | 'confirmation_required'
}

export interface SettingsState {
  settings: AppSettings
  providers: ProviderStatus
  shortcuts: ShortcutStatus
}

/** Drafts exist only on this device until the first question is sent. The cloud stores 'active' or 'archived'. */
export type SessionStatus = 'draft' | 'active' | 'archived'

export interface Session {
  id: string
  title: string
  status: SessionStatus
  createdAt: number
  updatedAt: number
}

export interface ChatMessage {
  id: string
  sessionId: string
  role: 'user' | 'assistant'
  content: string
  provider: Provider | null
  model: string | null
  responseGroupId: string | null
  inputTokens: number | null
  outputTokens: number | null
  createdAt: number
}

/** What the renderer may know about an attachment. File paths never cross the process boundary. */
export interface AttachmentRef {
  id: string
  sessionId: string
  messageId: string | null
  mimeType: string
  width: number
  height: number
  createdAt: number
}

export interface AttachmentPreview extends AttachmentRef {
  /** Downscaled JPEG as a data URL, safe to drop into an <img>. */
  previewDataUrl: string
}

export interface SessionDetail {
  session: Session
  messages: ChatMessage[]
  attachments: AttachmentRef[]
}

export interface OverlayFrame {
  /** JPEG data URL of the full captured display. */
  dataUrl: string
  imageWidth: number
  imageHeight: number
}

export interface SelectionRect {
  x: number
  y: number
  width: number
  height: number
  /** Logical size of the overlay the rectangle was drawn in. */
  overlayWidth: number
  overlayHeight: number
}

export interface SendRequest {
  sessionId: string
  prompt: string
  attachmentId?: string
  mode: ProviderMode
}

export interface StartedRequest {
  requestId: string
  provider: Provider
  model: string
}

export interface SendResult {
  userMessage: ChatMessage
  responseGroupId: string
  requests: StartedRequest[]
}

export interface StreamIdentity {
  requestId: string
  sessionId: string
  responseGroupId: string
  provider: Provider
  model: string
}

export type StreamEvent =
  | ({ type: 'start' } & StreamIdentity)
  | ({ type: 'chunk'; text: string } & StreamIdentity)
  /** `saved` is false when the answer streamed fine but could not be written to the account. */
  | ({ type: 'done'; message: ChatMessage; saved: boolean } & StreamIdentity)
  | ({ type: 'cancelled'; message: ChatMessage | null } & StreamIdentity)
  | ({ type: 'error'; error: AppError } & StreamIdentity)

export type AppErrorCode =
  | 'CAPTURE_UNAVAILABLE'
  | 'CAPTURE_EMPTY'
  | 'SELECTION_INVALID'
  | 'IMAGE_PROCESSING'
  | 'ATTACHMENT_NOT_FOUND'
  | 'PROVIDER_NOT_CONFIGURED'
  | 'INVALID_API_KEY'
  | 'RATE_LIMIT'
  | 'QUOTA_EXCEEDED'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'MODEL_UNSUPPORTED'
  | 'IMAGE_UNSUPPORTED'
  | 'INVALID_REQUEST'
  | 'SERVER_ERROR'
  | 'CANCELLED'
  | 'SECURE_STORAGE_UNAVAILABLE'
  | 'SHORTCUT_CONFLICT'
  | 'SESSION_NOT_FOUND'
  | 'DATABASE'
  | 'STORAGE_FAILED'
  | 'SUPABASE_NOT_CONFIGURED'
  | 'AUTH_REQUIRED'
  | 'AUTH_FAILED'
  | 'EMAIL_NOT_CONFIRMED'
  | 'CLOUD_UNAVAILABLE'
  | 'IPC_VALIDATION'
  | 'IPC_FORBIDDEN'
  | 'UNKNOWN'

export interface AppError {
  code: AppErrorCode
  /** Safe to show to the user. Never contains stack traces, keys or raw provider payloads. */
  message: string
  provider?: Provider
  retryable?: boolean
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: AppError }

export interface StorageStats {
  /** Conversations in the signed-in account. */
  sessions: number
  /** Screenshots attached to those conversations. */
  screenshots: number
  /** How many of them are also stored in Supabase Storage. */
  syncedScreenshots: number
  /** Disk space used by screenshot files on this device. */
  localScreenshotBytes: number
  screenshotsPath: string
}

export interface AppInfo {
  name: string
  version: string
  platform: string
  userDataPath: string
}

export interface AppNotice {
  level: 'info' | 'warning' | 'error'
  message: string
}
