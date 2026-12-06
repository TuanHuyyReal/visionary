import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { SupportedStorage } from '@supabase/supabase-js'
import type { Cipher } from '../security/SecureStorage'

/**
 * Storage adapter that lets supabase-js keep its session (access and refresh tokens) across
 * restarts without writing them to disk in the clear. The whole map is encrypted with the OS
 * cipher (DPAPI through Electron safeStorage on Windows). When no cipher is available the session
 * is kept in memory only, so the user simply signs in again next time.
 */
export class EncryptedAuthStorage implements SupportedStorage {
  private readonly values = new Map<string, string>()
  private writeChain: Promise<void> = Promise.resolve()
  private readonly ready: Promise<void>

  constructor(
    private readonly file: string,
    private readonly cipher: Cipher
  ) {
    this.ready = this.load()
  }

  async getItem(key: string): Promise<string | null> {
    await this.ready
    return this.values.get(key) ?? null
  }

  async setItem(key: string, value: string): Promise<void> {
    await this.ready
    this.values.set(key, value)
    await this.persist()
  }

  async removeItem(key: string): Promise<void> {
    await this.ready
    this.values.delete(key)
    await this.persist()
  }

  private async load(): Promise<void> {
    if (!existsSync(this.file) || !this.available()) return
    try {
      const plain = await this.cipher.decrypt(readFileSync(this.file))
      const parsed = JSON.parse(plain) as Record<string, string>
      for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string') this.values.set(k, v)
    } catch {
      // An unreadable file (different OS user, corrupted) just means a fresh sign-in.
    }
  }

  /** Writes are queued so concurrent token refreshes cannot interleave. */
  private persist(): Promise<void> {
    this.writeChain = this.writeChain.then(() => this.writeNow()).catch(() => undefined)
    return this.writeChain
  }

  private async writeNow(): Promise<void> {
    if (!this.available()) return
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    const encrypted = await this.cipher.encrypt(JSON.stringify(Object.fromEntries(this.values)))
    writeFileSync(tmp, encrypted, {
      mode: 0o600
    })
    renameSync(tmp, this.file)
  }

  private available(): boolean {
    try {
      return this.cipher.isAvailable()
    } catch {
      return false
    }
  }
}
