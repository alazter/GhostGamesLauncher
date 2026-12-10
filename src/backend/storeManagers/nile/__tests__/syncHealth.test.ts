import { classifyNileSyncOutput, isValidSyncpoint } from '../syncHealth'

describe('Nile sync health', () => {
  describe('isValidSyncpoint', () => {
    it('accepts a timestamp written by Nile', () => {
      expect(isValidSyncpoint('1796807353.1368')).toBe(true)
      expect(isValidSyncpoint(Buffer.from('1796807353'))).toBe(true)
    })

    it('accepts an empty file (Nile treats it as no syncpoint)', () => {
      expect(isValidSyncpoint('')).toBe(true)
    })

    it('rejects a file filled with NUL bytes after an unclean shutdown', () => {
      expect(isValidSyncpoint(Buffer.alloc(17))).toBe(false)
    })

    it('rejects text that is not a number', () => {
      expect(isValidSyncpoint('abc')).toBe(false)
    })
  })

  describe('classifyNileSyncOutput', () => {
    it('detects the crash caused by a corrupted syncpoint', () => {
      const stderr = [
        'INFO [LIBRARY]:\t Synchronizing library',
        'Traceback (most recent call last):',
        '  File "nile\\api\\library.py", line 77, in sync',
        "ValueError: could not convert string to float: '\\x00\\x00'",
        "[PYI-32092:ERROR] Failed to execute script 'cli' due to unhandled exception!"
      ].join('\n')
      expect(classifyNileSyncOutput(stderr)).toBe('corrupt-syncpoint')
    })

    it('detects a session Amazon no longer accepts', () => {
      expect(
        classifyNileSyncOutput(
          'ERROR [AUTH_MANAGER]:\t Failed to refresh the token <Response [400]>'
        )
      ).toBe('auth-expired')
      expect(
        classifyNileSyncOutput(
          "Traceback (most recent call last):\nKeyError: 'entitlements'"
        )
      ).toBe('auth-expired')
    })

    it('does not treat being offline as an expired session', () => {
      expect(
        classifyNileSyncOutput(
          'ERROR [AUTH_MANAGER]:\t Failed to refresh the token ConnectionError: Max retries exceeded'
        )
      ).toBe('offline')
    })

    it('reports a normal sync as ok', () => {
      expect(
        classifyNileSyncOutput('INFO [LIBRARY]:\t Synchronizing library')
      ).toBe('ok')
    })

    it('reports other crashes as a generic error', () => {
      expect(
        classifyNileSyncOutput(
          'Traceback (most recent call last):\nZeroDivisionError: division by zero'
        )
      ).toBe('error')
    })
  })
})
