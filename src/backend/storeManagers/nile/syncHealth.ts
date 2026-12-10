/**
 * Helpers that keep the Amazon (Nile) library sync healthy.
 *
 * Nile writes its config files without an atomic rename, so an unclean
 * shutdown can leave them full of NUL bytes. A corrupted `syncpoint.raw`
 * makes every `nile library sync` crash before it even talks to Amazon
 * (`float()` of the NUL bytes), and `--force` does not help because the file
 * is parsed before the flag is checked. The account is still valid, but the
 * library comes back with 0 games on every refresh.
 *
 * Everything here is pure and cheap: no timers, no polling, and callers only
 * touch the disk when a file is actually broken or a state actually changes.
 */

export type NileSyncOutcome =
  | 'ok'
  | 'corrupt-syncpoint'
  | 'auth-expired'
  | 'offline'
  | 'error'

/**
 * A valid syncpoint is either empty (Nile treats it as "no syncpoint") or a
 * plain number written by Nile itself (a unix timestamp).
 */
export function isValidSyncpoint(content: Buffer | string): boolean {
  const text = typeof content === 'string' ? content : content.toString('utf-8')
  if (text.includes('\u0000')) return false
  const trimmed = text.trim()
  if (!trimmed) return true
  return Number.isFinite(Number(trimmed))
}

const CORRUPT_SYNCPOINT_PATTERNS = [
  /could not convert string to float/i,
  /library\.py.*\bsync\b[\s\S]*ValueError/i
]

// Signs that Amazon rejected the stored credentials (refresh token revoked,
// encrypted credential store unreadable, or the API answered without data
// because the bearer token is no longer accepted).
const AUTH_PATTERNS = [
  /Failed to refresh the token/i,
  /User not logged in/i,
  /KeyError: ['"](entitlements|tokens|bearer|access_token|refresh_token)['"]/i,
  /InvalidToken|Unauthorized/i,
  /Incorrect padding|Padding is incorrect|MAC check failed/i
]

const OFFLINE_PATTERNS = [
  // Amazon having a bad moment (5xx) is not the user's session expiring
  /<Response \[5\d\d\]>/,
  /ConnectionError|Max retries exceeded|NameResolutionError|getaddrinfo|Temporary failure in name resolution|timed out/i
]

/**
 * Classifies the output of `nile library sync`. Nile logs to stderr, and an
 * unhandled exception prints a Python traceback there as well.
 */
export function classifyNileSyncOutput(
  stderr: string,
  error?: string
): NileSyncOutcome {
  const text = `${stderr ?? ''}\n${error ?? ''}`
  if (CORRUPT_SYNCPOINT_PATTERNS.some((re) => re.test(text))) {
    return 'corrupt-syncpoint'
  }
  // Offline first: a refresh that failed because there is no network is not
  // an expired session, and must not ask the user to sign in again.
  if (OFFLINE_PATTERNS.some((re) => re.test(text))) {
    return 'offline'
  }
  if (AUTH_PATTERNS.some((re) => re.test(text))) {
    return 'auth-expired'
  }
  if (
    /Traceback \(most recent call last\)|Failed to execute script/i.test(text)
  ) {
    return 'error'
  }
  if (error && error.trim()) {
    return 'error'
  }
  return 'ok'
}
