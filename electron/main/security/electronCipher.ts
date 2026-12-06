import { safeStorage } from 'electron'
import type { Cipher } from './SecureStorage'

/**
 * Electron safeStorage as a Cipher. On Windows this is backed by DPAPI. On Linux, a "basic_text"
 * backend means no real keyring is present, which is treated as unavailable rather than silently
 * storing keys with weak protection.
 */
export const electronCipher: Cipher = {
  isAvailable() {
    if (!safeStorage.isAsyncEncryptionAvailable()) return false
    if (process.platform === 'linux') {
      return safeStorage.getSelectedStorageBackend() !== 'basic_text'
    }
    return true
  },
  encrypt: (plain) => safeStorage.encryptStringAsync(plain),
  async decrypt(data) {
    const decrypted = await safeStorage.decryptStringAsync(data)
    if (!decrypted.shouldReEncrypt) return decrypted.result
    return (await safeStorage.decryptStringAsync(data)).result
  }
}
