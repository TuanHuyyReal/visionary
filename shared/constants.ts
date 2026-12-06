import type { Provider } from './types'

export const APP_NAME = 'Visionary'
export const APP_ID = 'com.visionary.desktop'

export const DEFAULT_CAPTURE_SHORTCUT = 'Control+Shift+Space'
export const DEFAULT_TOGGLE_SHORTCUT = 'Control+Alt+Space'

/** Image pipeline defaults. Every consumer reads from here instead of scattering literals. */
export const IMAGE_CONFIG = {
  /** Longest side after optimisation, in pixels. */
  maxDimension: 2000,
  jpegQuality: 85,
  /** Hard ceiling for the encoded image that is sent to a provider. */
  maxBytes: 8 * 1024 * 1024,
  /** Smallest selection edge, in screenshot pixels, that counts as a deliberate selection. */
  minSelectionPixels: 8,
  /** Longest side of the preview shown in the floating window. */
  previewDimension: 960
} as const

export const CAPTURE_CONFIG = {
  /** Time to let the floating window disappear from the compositor before grabbing the screen. */
  hideDelayMs: 220,
  /** The overlay closes itself if it is left open this long. */
  overlayTimeoutMs: 5 * 60 * 1000
} as const

export const LIMITS = {
  promptMaxChars: 20_000,
  titleMaxChars: 120,
  /** Rough token budget for text history sent with a follow-up question. */
  historyTokenBudget: 24_000,
  /** Maximum number of screenshots attached to a single provider request. */
  maxImagesPerRequest: 3
} as const

export const AI_CONFIG = {
  /** Abort a stream that has produced nothing for this long. */
  idleTimeoutMs: 60_000,
  /** Automatic retries for transient failures that happen before any text streamed. */
  maxRetries: 2,
  retryBaseDelayMs: 700
} as const

export const DEFAULT_MODELS: Record<Provider, string> = {
  openai: 'gpt-5.5',
  gemini: 'gemini-3.7-flash'
}

/** Suggestions only. Model identifiers change, so users can type any ID in Settings. */
export const MODEL_SUGGESTIONS: Record<Provider, string[]> = {
  openai: ['gpt-5.5', 'gpt-5.4-mini', 'gpt-5-mini'],
  gemini: ['gemini-3.7-flash', 'gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-3.1-pro-preview']
}

export const PROVIDER_LABELS: Record<Provider, string> = {
  openai: 'OpenAI',
  gemini: 'Gemini'
}

export const RETENTION_OPTIONS = [0, 7, 30, 90, 365] as const
