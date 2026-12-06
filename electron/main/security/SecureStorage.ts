import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Provider } from '@shared/types'
import { AppException } from '@shared/errors'

/** The encryption primitive. Electron's safeStorage in production, a fake in tests. */
export interface Cipher {
  isAvailable(): boolean
  encrypt(plain: string): Promise<Buffer>
  decrypt(data: Buffer): Promise<string>
}

interface KeyFile {
  version: 1
  keys: Partial<Record<Provider, string>>
}

/**
 * Stores provider API keys encrypted at rest, in a file of its own. Keys are only ever returned to
 * code running in the main process. The renderer can learn whether a key exists, never its value.
 */
export class SecureStorage {
  constructor(
    private readonly file: string,
    private readonly cipher: Cipher
  ) {}

  isAvailable(): boolean {
    try {
      return this.cipher.isAvailable()
    } catch {
      return false
    }
  }

  has(provider: Provider): boolean {
    return typeof this.read().keys[provider] === 'string'
  }

  /** Main process only. Returns null when no key is stored or it can no longer be decrypted. */
  async get(provider: Provider): Promise<string | null> {
    const encoded = this.read().keys[provider]
    if (!encoded || !this.isAvailable()) return null
    try {
      return await this.cipher.decrypt(Buffer.from(encoded, 'base64'))
    } catch {
      return null
    }
  }

  async set(provider: Provider, apiKey: string): Promise<void> {
    if (!this.isAvailable()) {
      throw new AppException(
        'SECURE_STORAGE_UNAVAILABLE',
        'Secure storage is not available on this system, so the key was not saved.'
      )
    }
    const data = this.read()
    data.keys[provider] = (await this.cipher.encrypt(apiKey)).toString('base64')
    this.write(data)
  }

  delete(provider: Provider): void {
    const data = this.read()
    if (!(provider in data.keys)) return
    delete data.keys[provider]
    this.write(data)
  }

  private read(): KeyFile {
    if (!existsSync(this.file)) return { version: 1, keys: {} }
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<KeyFile>
      return { version: 1, keys: typeof parsed.keys === 'object' && parsed.keys ? parsed.keys : {} }
    } catch {
      return { version: 1, keys: {} }
    }
  }

  private write(data: KeyFile): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, this.file)
    try {
      chmodSync(this.file, 0o600)
    } catch {
      // chmod is best effort on Windows.
    }
  }
}
