import { LogOut } from 'lucide-react'
import type { AuthState } from '@shared/types'
import { Button, SettingRow } from '@/components/ui/primitives'
import { useAuthStore } from '@/stores/authStore'

export function AccountSection({ auth }: { auth: AuthState }) {
  const { signOut, busy, error } = useAuthStore()
  return (
    <div>
      <SettingRow
        label="Signed in as"
        description="Your conversations are stored in this account. Only you can read them: access is enforced by the database, not just by the app."
      >
        <span className="selectable font-mono text-xs">{auth.user?.email ?? 'Not signed in'}</span>
      </SettingRow>
      {auth.user ? (
        <SettingRow
          label="Sign out"
          description="Ends the session on this device. Your data stays in your account."
        >
          <Button
            icon={<LogOut className="size-3.5" aria-hidden />}
            busy={busy}
            onClick={() => void signOut()}
          >
            Sign out
          </Button>
        </SettingRow>
      ) : (
        <p className="py-3 text-dim">Sign in from the assistant window to see your account here.</p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
