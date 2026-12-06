import { MotionConfig } from 'framer-motion'
import type { ReactNode } from 'react'

/** Respects the OS "reduce motion" setting for every animation in the app. */
export function Providers({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>
}
