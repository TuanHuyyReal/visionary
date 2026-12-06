import type { AuthState, AuthUser, SignUpResult } from '@shared/types'
import { AppException } from '@shared/errors'
import { authException } from '../cloud/errors'
import type { SupabaseService } from '../cloud/SupabaseService'
import type { Logger } from '../logging/Logger'

type Listener = (state: AuthState) => void

/** Account management on top of Supabase Auth (email and password). */
export class AuthService {
  private user: AuthUser | null = null
  private readonly listeners = new Set<Listener>()

  constructor(
    private readonly cloud: SupabaseService,
    private readonly logger: Logger
  ) {}

  /** Restores a saved session and starts listening for sign-in, sign-out and token refreshes. */
  async init(): Promise<void> {
    if (!this.cloud.configured) return
    const auth = this.cloud.client().auth
    // Only record state here. Calling other supabase-js methods inside this callback can deadlock.
    auth.onAuthStateChange((_event, session) => {
      const next = session?.user ? { id: session.user.id, email: session.user.email ?? '' } : null
      const changed = next?.id !== this.user?.id
      this.user = next
      if (changed) this.emit()
    })
    try {
      const { data } = await auth.getSession()
      if (data.session?.user) {
        this.user = { id: data.session.user.id, email: data.session.user.email ?? '' }
      }
    } catch (error) {
      this.logger.warn('Could not restore the saved session', error)
    }
  }

  getState(): AuthState {
    return { configured: this.cloud.configured, user: this.user }
  }

  async signIn(email: string, password: string): Promise<AuthState> {
    const { data, error } = await this.cloud
      .client()
      .auth.signInWithPassword({ email, password })
      .catch((e) => {
        throw authException(e)
      })
    if (error) throw authException(error)
    if (data.user) this.user = { id: data.user.id, email: data.user.email ?? email }
    this.emit()
    return this.getState()
  }

  async signUp(email: string, password: string): Promise<SignUpResult> {
    const { data, error } = await this.cloud
      .client()
      .auth.signUp({ email, password })
      .catch((e) => {
        throw authException(e)
      })
    if (error) throw authException(error)
    // With email confirmation enabled, Supabase creates the user but returns no session.
    if (!data.session) return { status: 'confirmation_required' }
    this.user = { id: data.session.user.id, email: data.session.user.email ?? email }
    this.emit()
    return { status: 'signed_in' }
  }

  async signOut(): Promise<AuthState> {
    try {
      // Local scope: ends this device's session without revoking the user's other devices.
      const { error } = await this.cloud.client().auth.signOut({ scope: 'local' })
      if (error) throw authException(error)
    } catch (error) {
      // A failed network call must not trap the user in a signed-in state on this machine.
      this.logger.warn('Sign-out request failed; clearing the local session anyway', error)
    }
    this.user = null
    this.emit()
    return this.getState()
  }

  /** The signed-in user's ID, or an AUTH_REQUIRED error. */
  requireUserId(): string {
    if (!this.user) throw new AppException('AUTH_REQUIRED', 'Sign in to continue.')
    return this.user.id
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(): void {
    const state = this.getState()
    for (const listener of this.listeners) listener(state)
  }
}
