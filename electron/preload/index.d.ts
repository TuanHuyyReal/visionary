import type { VisionaryApi } from '../../shared/types/api'

declare global {
  interface Window {
    /** Exposed by the preload script. The only bridge between the page and the main process. */
    visionary: VisionaryApi
  }
}

export {}
