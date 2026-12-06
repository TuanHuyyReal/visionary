import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { EncryptedAuthStorage } from '../../electron/main/cloud/EncryptedAuthStorage'
import { SecureStorage, type Cipher } from '../../electron/main/security/SecureStorage'

/** XOR "encryption": reversible and obviously not plaintext, enough to prove the plumbing. */
function fakeCipher(available = true): Cipher {
  const mask = 0x5a
  return {
    isAvailable: () => available,
    encrypt: async (plain) =>
      Buffer.from(Buffer.from(plain, 'utf8').map((b) => b ^ mask)),
    decrypt: async (data) => Buffer.from(data.map((b) => b ^ mask)).toString('utf8')
  }
}

let dir = ''
const fresh = () => (dir = mkdtempSync(join(tmpdir(), 'visionary-secure-')))
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

describe('SecureStorage', () => {
  it('stores keys encrypted, never as plaintext on disk', async () => {
    const file = join(fresh(), 'keys.json')
    const storage = new SecureStorage(file, fakeCipher())
    await storage.set('openai', 'sk-test-SECRET-1234567890')
    const onDisk = readFileSync(file, 'utf8')
    expect(onDisk).not.toContain('SECRET')
    expect(onDisk).not.toContain('sk-test')
    expect(await storage.get('openai')).toBe('sk-test-SECRET-1234567890')
  })

  it('reports whether a key exists without exposing it, and supports update and delete', async () => {
    const storage = new SecureStorage(join(fresh(), 'keys.json'), fakeCipher())
    expect(storage.has('gemini')).toBe(false)
    await storage.set('gemini', 'AIza-first-key-value-123456')
    expect(storage.has('gemini')).toBe(true)
    await storage.set('gemini', 'AIza-second-key-value-12345')
    expect(await storage.get('gemini')).toBe('AIza-second-key-value-12345')
    storage.delete('gemini')
    expect(storage.has('gemini')).toBe(false)
    expect(await storage.get('gemini')).toBeNull()
  })

  it('keeps providers separate', async () => {
    const storage = new SecureStorage(join(fresh(), 'keys.json'), fakeCipher())
    await storage.set('openai', 'sk-aaaaaaaaaaaaaaaa')
    await storage.set('gemini', 'AIzaBBBBBBBBBBBBBBBBBBBB')
    storage.delete('openai')
    expect(await storage.get('gemini')).toBe('AIzaBBBBBBBBBBBBBBBBBBBB')
  })

  it('refuses to save when secure storage is unavailable', async () => {
    const storage = new SecureStorage(join(fresh(), 'keys.json'), fakeCipher(false))
    expect(storage.isAvailable()).toBe(false)
    await expect(storage.set('openai', 'sk-aaaaaaaaaaaaaaaa')).rejects.toThrow(
      /Secure storage is not available/
    )
    expect(await storage.get('openai')).toBeNull()
  })

  it('survives a corrupted file', async () => {
    const file = join(fresh(), 'keys.json')
    writeFileSync(file, '{not json')
    const storage = new SecureStorage(file, fakeCipher())
    expect(storage.has('openai')).toBe(false)
    await storage.set('openai', 'sk-aaaaaaaaaaaaaaaa')
    expect(await storage.get('openai')).toBe('sk-aaaaaaaaaaaaaaaa')
  })
})

describe('EncryptedAuthStorage (Supabase session persistence)', () => {
  it('persists the session encrypted and restores it in a new instance', async () => {
    const file = join(fresh(), 'auth.bin')
    const first = new EncryptedAuthStorage(file, fakeCipher())
    await first.setItem(
      'sb-auth-token',
      JSON.stringify({ access_token: 'JWT-SECRET-ACCESS', refresh_token: 'REFRESH-SECRET' })
    )
    const raw = readFileSync(file).toString('latin1')
    expect(raw).not.toContain('JWT-SECRET-ACCESS')
    expect(raw).not.toContain('REFRESH-SECRET')

    const second = new EncryptedAuthStorage(file, fakeCipher())
    expect(JSON.parse((await second.getItem('sb-auth-token')) as string).access_token).toBe(
      'JWT-SECRET-ACCESS'
    )
    await second.removeItem('sb-auth-token')
    expect(await new EncryptedAuthStorage(file, fakeCipher()).getItem('sb-auth-token')).toBeNull()
  })

  it('never writes tokens to disk when encryption is unavailable (memory only)', async () => {
    const file = join(fresh(), 'auth.bin')
    const storage = new EncryptedAuthStorage(file, fakeCipher(false))
    await storage.setItem('k', 'v')
    expect(await storage.getItem('k')).toBe('v')
    expect(() => readFileSync(file)).toThrow()
    expect(await new EncryptedAuthStorage(file, fakeCipher(false)).getItem('k')).toBeNull()
  })

  it('serialises concurrent writes without losing keys', async () => {
    const file = join(fresh(), 'auth.bin')
    const storage = new EncryptedAuthStorage(file, fakeCipher())
    await Promise.all(Array.from({ length: 20 }, (_, i) => storage.setItem(`k${i}`, `v${i}`)))
    const reloaded = new EncryptedAuthStorage(file, fakeCipher())
    expect(await reloaded.getItem('k19')).toBe('v19')
    expect(await reloaded.getItem('k0')).toBe('v0')
  })
})

describe('cipher selection', () => {
  const real: Cipher = {
    isAvailable: () => true,
    encrypt: async (p) => Buffer.from(p),
    decrypt: async (d) => d.toString()
  }

  it('uses the real cipher by default', async () => {
    const { selectCipher } = await import('../../electron/main/security/selectCipher')
    expect(selectCipher(real, { isPackaged: false, env: {} })).toBe(real)
  })

  it('only uses the test cipher for an unpackaged app with the dedicated variable', async () => {
    const { selectCipher, insecureTestCipher } =
      await import('../../electron/main/security/selectCipher')
    expect(
      selectCipher(real, { isPackaged: false, env: { VISIONARY_INSECURE_TEST_CIPHER: '1' } })
    ).toBe(insecureTestCipher)
  })

  it('can never be switched on in a packaged (installed) app, whatever the environment says', async () => {
    const { selectCipher } = await import('../../electron/main/security/selectCipher')
    expect(
      selectCipher(real, { isPackaged: true, env: { VISIONARY_INSECURE_TEST_CIPHER: '1' } })
    ).toBe(real)
  })
})
