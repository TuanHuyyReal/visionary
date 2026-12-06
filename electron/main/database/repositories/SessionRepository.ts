import type { Session } from '@shared/types'
import type { SupabaseService } from '../../cloud/SupabaseService'
import { cloudException, unwrap } from '../../cloud/errors'
import type { SessionStore } from '../types'
import { toSession, type SessionRow } from './mappers'

/** An id that matches no row, used because PostgREST requires a filter on bulk deletes. */
const NIL_UUID = '00000000-0000-0000-0000-000000000000'

export class SessionRepository implements SessionStore {
  constructor(private readonly cloud: SupabaseService) {}

  async create(input: { id: string; title: string }): Promise<Session> {
    await this.cloud.requireUserId()
    const row = unwrap(
      await this.cloud
        .client()
        .from('sessions')
        .insert({ id: input.id, title: input.title })
        .select()
        .single<SessionRow>(),
      'The conversation could not be saved.'
    )
    return toSession(row)
  }

  async get(id: string): Promise<Session | null> {
    await this.cloud.requireUserId()
    const row = unwrap(
      await this.cloud.client().from('sessions').select('*').eq('id', id).maybeSingle<SessionRow>()
    )
    return row ? toSession(row) : null
  }

  async listActive(): Promise<Session[]> {
    await this.cloud.requireUserId()
    const rows = unwrap(
      await this.cloud
        .client()
        .from('sessions')
        .select('*')
        .eq('status', 'active')
        .order('updated_at', { ascending: false })
        .limit(500)
        .returns<SessionRow[]>()
    )
    return rows.map(toSession)
  }

  async delete(id: string): Promise<void> {
    await this.cloud.requireUserId()
    const { error } = await this.cloud.client().from('sessions').delete().eq('id', id)
    if (error) throw cloudException(error, 'The conversation could not be deleted.')
  }

  async deleteAll(): Promise<void> {
    await this.cloud.requireUserId()
    const { error } = await this.cloud.client().from('sessions').delete().neq('id', NIL_UUID)
    if (error) throw cloudException(error, 'History could not be cleared.')
  }

  async listIdsOlderThan(cutoffMs: number): Promise<string[]> {
    await this.cloud.requireUserId()
    const rows = unwrap(
      await this.cloud
        .client()
        .from('sessions')
        .select('id')
        .lt('updated_at', new Date(cutoffMs).toISOString())
        .returns<Array<{ id: string }>>()
    )
    return rows.map((r) => r.id)
  }
}
