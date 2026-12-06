import { useState } from 'react'
import { LogoMark, Button } from '@/components/ui/primitives'
import { useAuthStore } from '@/stores/authStore'

const field =
  'no-drag h-9 w-full rounded-lg border border-line bg-surface px-3 outline-none transition placeholder:text-faint focus:border-accent'

/** Sign in or create an account. Conversations live in the user's own Supabase account. */
export function AuthScreen() {
  const { busy, error, info, signIn, signUp, clearMessages } = useAuthStore()
  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    void (mode === 'signin' ? signIn(email.trim(), password) : signUp(email.trim(), password))
  }

  return (
    <div className="grid flex-1 place-items-center overflow-y-auto px-6 py-6">
      <form onSubmit={submit} className="w-full max-w-[18rem]">
        <LogoMark className="mb-3 size-9 text-accent" />
        <h1 className="text-lg font-semibold">
          {mode === 'signin' ? 'Sign in to Visionary' : 'Create your account'}
        </h1>
        <p className="mb-5 mt-1 text-dim">
          Your conversations are stored privately in your own account and are visible only to you.
        </p>

        <label className="mb-3 block">
          <span className="mb-1 block text-xs font-medium text-dim">Email</span>
          <input
            className={field}
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
        </label>
        <label className="mb-4 block">
          <span className="mb-1 block text-xs font-medium text-dim">Password</span>
          <input
            className={field}
            type="password"
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            required
            minLength={mode === 'signup' ? 8 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'signup' ? 'At least 8 characters' : ''}
          />
        </label>

        {error && (
          <p role="alert" className="selectable mb-3 text-sm text-danger">
            {error}
          </p>
        )}
        {info && (
          <p role="status" className="selectable mb-3 text-sm text-ok">
            {info}
          </p>
        )}

        <Button type="submit" variant="primary" className="w-full" busy={busy}>
          {mode === 'signin' ? 'Sign in' : 'Create account'}
        </Button>
        <button
          type="button"
          className="no-drag mt-3 w-full text-center text-xs text-dim hover:text-ink"
          onClick={() => {
            clearMessages()
            setMode(mode === 'signin' ? 'signup' : 'signin')
          }}
        >
          {mode === 'signin' ? 'No account yet? Create one' : 'Already have an account? Sign in'}
        </button>
      </form>
    </div>
  )
}

/** Shown when the build has no Supabase URL and anon key: nothing else can work without them. */
export function SetupNotice() {
  return (
    <div className="grid flex-1 place-items-center px-8 text-center">
      <div className="max-w-xs">
        <LogoMark className="mx-auto mb-3 size-9 text-faint" />
        <h1 className="text-[15px] font-semibold">Supabase is not configured</h1>
        <p className="mt-1.5 text-dim">
          This build has no Supabase project. Set{' '}
          <code className="font-mono text-[12px]">MAIN_VITE_SUPABASE_URL</code> and{' '}
          <code className="font-mono text-[12px]">MAIN_VITE_SUPABASE_ANON_KEY</code> in{' '}
          <code className="font-mono text-[12px]">.env</code>, then rebuild.
        </p>
      </div>
    </div>
  )
}
