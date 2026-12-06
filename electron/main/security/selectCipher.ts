import type { Cipher } from './SecureStorage'

/**
 * A reversible scramble used ONLY by automated end-to-end tests on machines (like CI containers)
 * that have no OS keyring. It is not encryption and must never protect real data.
 */
export const insecureTestCipher: Cipher = {
  isAvailable: () => true,
  encrypt: async (plain) =>
    Buffer.from(Buffer.from(plain, 'utf8').map((byte) => byte ^ 0x5a)),
  decrypt: async (data) => Buffer.from(data.map((byte) => byte ^ 0x5a)).toString('utf8')
}

/**
 * Chooses the cipher for secrets. The test cipher is only reachable when the app is NOT packaged and
 * a dedicated variable is set. `app.isPackaged` is fixed by how the app was built, so an installed
 * copy of Visionary can never be switched to it through its environment.
 */
export function selectCipher(
  real: Cipher,
  options: { isPackaged: boolean; env: Record<string, string | undefined> }
): Cipher {
  if (!options.isPackaged && options.env['VISIONARY_INSECURE_TEST_CIPHER'] === '1')
    return insecureTestCipher
  return real
}
