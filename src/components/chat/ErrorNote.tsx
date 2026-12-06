import { TriangleAlert } from 'lucide-react'
import type { AppError } from '@shared/types'
import { Button } from '@/components/ui/primitives'

const SETTINGS_CODES = new Set([
  'PROVIDER_NOT_CONFIGURED',
  'INVALID_API_KEY',
  'MODEL_UNSUPPORTED',
  'IMAGE_UNSUPPORTED',
  'QUOTA_EXCEEDED'
])

/** A readable failure for one answer, with a way to fix it when the fix is in Settings. */
export function ErrorNote({
  error,
  onOpenSettings
}: {
  error: AppError
  onOpenSettings: () => void
}) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="selectable text-ink">{error.message}</p>
        {SETTINGS_CODES.has(error.code) && (
          <Button size="sm" variant="secondary" className="mt-2" onClick={onOpenSettings}>
            Open settings
          </Button>
        )}
      </div>
    </div>
  )
}
