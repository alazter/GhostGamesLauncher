import { createHash } from 'crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  compareRunnerVersions,
  disposeStoreRunnersTimers,
  getManagedStoreRunnerPath,
  getStoreRunnersState,
  initializeStoreRunners,
  isCompatibleRunnerUpgrade,
  isTrustedGitHubDownloadUrl,
  parseRunnerSemver,
  runStoreRunnersBackgroundCheck,
  selectRunnerReleaseAsset,
  storeRunnerAction,
  type GitHubReleaseAsset
} from '../storeRunnersUpdater'

function sha256(buf: Buffer): string {
  return `sha256:${createHash('sha256').update(buf).digest('hex')}`
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function makeJsonResponse(data: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    url: 'https://api.github.com/repos/test/test/releases/latest',
    json: () => Promise.resolve(data)
  } as unknown as Response
}

function makeBinaryResponse(
  buf: Buffer,
  url = 'https://objects.githubusercontent.com/test/runner.exe',
  ok = true,
  status = 200
): Response {
  return {
    ok,
    status,
    url,
    arrayBuffer: () =>
      Promise.resolve(
        buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
      )
  } as unknown as Response
}

describe('storeRunnersUpdater', () => {
  let tempDir: string
  let releaseTagsFile: string

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'ghost-store-runners-test-'))
    releaseTagsFile = join(tempDir, '.release_tags')
    writeFileSync(
      releaseTagsFile,
      JSON.stringify({
        gogdl: 'v1.4.1',
        legendary: '0.21.0',
        nile: 'v1.2.0',
        comet: 'v0.2.0'
      }),
      'utf8'
    )
  })

  afterEach(() => {
    disposeStoreRunnersTimers()
    rmSync(tempDir, { recursive: true, force: true })
  })

  describe('semver parsing, comparison and major compatibility guard', () => {
    test('parses and compares tags with or without leading v', () => {
      expect(parseRunnerSemver('v1.4.1')).toEqual({
        major: 1,
        minor: 4,
        patch: 1,
        raw: 'v1.4.1'
      })
      expect(compareRunnerVersions('v1.4.1', '1.3.0')).toBe(1)
      expect(compareRunnerVersions('0.21.1', '0.21.0')).toBe(1)
      expect(compareRunnerVersions('v0.4.1', 'v0.2.0')).toBe(1)
      expect(compareRunnerVersions('v1.2.0', '1.2.0')).toBe(0)
    })

    test('allows upgrades within same major line and blocks major jumps', () => {
      expect(isCompatibleRunnerUpgrade('v1.3.0', 'v1.4.1')).toEqual({
        compatible: true,
        isNewer: true,
        majorBlocked: false
      })
      expect(isCompatibleRunnerUpgrade('0.21.0', '0.21.1')).toEqual({
        compatible: true,
        isNewer: true,
        majorBlocked: false
      })
      expect(isCompatibleRunnerUpgrade('v0.2.0', 'v0.4.1')).toEqual({
        compatible: true,
        isNewer: true,
        majorBlocked: false
      })
      expect(isCompatibleRunnerUpgrade('v1.4.1', 'v2.0.0')).toEqual({
        compatible: false,
        isNewer: true,
        majorBlocked: true
      })
      expect(isCompatibleRunnerUpgrade('v0.4.1', 'v1.0.0')).toEqual({
        compatible: false,
        isNewer: true,
        majorBlocked: true
      })
      expect(isCompatibleRunnerUpgrade('v1.4.1', 'v1.4.1')).toEqual({
        compatible: false,
        isNewer: false,
        majorBlocked: false
      })
    })

    test('validates GitHub HTTPS download URLs strictly', () => {
      expect(
        isTrustedGitHubDownloadUrl(
          'https://github.com/Heroic-Games-Launcher/heroic-gogdl/releases/download/v1.4.1/gogdl_windows_x86_64.exe'
        )
      ).toBe(true)
      expect(
        isTrustedGitHubDownloadUrl(
          'https://objects.githubusercontent.com/github-production-release-asset/foo'
        )
      ).toBe(true)
      expect(
        isTrustedGitHubDownloadUrl('http://github.com/insecure.exe')
      ).toBe(false)
      expect(
        isTrustedGitHubDownloadUrl('https://evil.example.com/gogdl.exe')
      ).toBe(false)
    })
  })

  describe('release asset selection across platforms and architectures', () => {
    test('selects correct binaries for all 4 runners including case-insensitive macos and win32 arm64 fallback', () => {
      const gogdlAssets: GitHubReleaseAsset[] = [
        {
          name: 'gogdl_windows_x86_64.exe',
          browser_download_url: 'https://github.com/a/gogdl_windows_x86_64.exe'
        },
        {
          name: 'gogdl_macos_arm64',
          browser_download_url: 'https://github.com/a/gogdl_macos_arm64'
        },
        {
          name: 'gogdl_linux_arm64',
          browser_download_url: 'https://github.com/a/gogdl_linux_arm64'
        }
      ]
      expect(
        selectRunnerReleaseAsset('gogdl', gogdlAssets, 'win32', 'x64')?.name
      ).toBe('gogdl_windows_x86_64.exe')
      expect(
        selectRunnerReleaseAsset('gogdl', gogdlAssets, 'darwin', 'arm64')?.name
      ).toBe('gogdl_macos_arm64')
      expect(
        selectRunnerReleaseAsset('gogdl', gogdlAssets, 'linux', 'arm64')?.name
      ).toBe('gogdl_linux_arm64')

      const nileAssets: GitHubReleaseAsset[] = [
        {
          name: 'nile_windows_x86_64.exe',
          browser_download_url: 'https://github.com/a/nile_windows_x86_64.exe'
        }
      ]
      expect(
        selectRunnerReleaseAsset('nile', nileAssets, 'win32', 'arm64')?.name
      ).toBe('nile_windows_x86_64.exe')

      const legendaryAssets: GitHubReleaseAsset[] = [
        {
          name: 'legendary_windows_x64.exe',
          browser_download_url: 'https://github.com/a/legendary_windows_x64.exe'
        },
        {
          name: 'legendary_linux_x64',
          browser_download_url: 'https://github.com/a/legendary_linux_x64'
        }
      ]
      expect(
        selectRunnerReleaseAsset('legendary', legendaryAssets, 'win32', 'x64')
          ?.name
      ).toBe('legendary_windows_x64.exe')
      expect(
        selectRunnerReleaseAsset('legendary', legendaryAssets, 'linux', 'x64')
          ?.name
      ).toBe('legendary_linux_x64')

      const cometAssets: GitHubReleaseAsset[] = [
        {
          name: 'comet-x86_64-pc-windows-msvc.exe',
          browser_download_url:
            'https://github.com/a/comet-x86_64-pc-windows-msvc.exe'
        },
        {
          name: 'comet-aarch64-apple-darwin',
          browser_download_url: 'https://github.com/a/comet-aarch64-apple-darwin'
        }
      ]
      expect(
        selectRunnerReleaseAsset('comet', cometAssets, 'win32', 'x64')?.name
      ).toBe('comet-x86_64-pc-windows-msvc.exe')
      expect(
        selectRunnerReleaseAsset('comet', cometAssets, 'darwin', 'arm64')?.name
      ).toBe('comet-aarch64-apple-darwin')
    })
  })

  describe('update, verification, rollback, active-download guard and priority', () => {
    test('downloads, verifies SHA-256 and --version, activates managed binary, supports multi-step rollback and respects skippedVersion', async () => {
      const bin0211 = Buffer.from('MZ-fake-legendary-0.21.1-binary-payload')
      const bin0212 = Buffer.from('MZ-fake-legendary-0.21.2-binary-payload')
      let activeTag = '0.21.1'

      const fetchMock = jest.fn((input: RequestInfo | URL) => {
        const url = requestUrl(input)
        if (url.includes('legendary-gl/legendary/releases/latest')) {
          const buf = activeTag === '0.21.1' ? bin0211 : bin0212
          return Promise.resolve(
            makeJsonResponse({
              tag_name: activeTag,
              published_at: '2026-10-01T12:00:00Z',
              html_url: `https://github.com/legendary-gl/legendary/releases/tag/${activeTag}`,
              assets: [
                {
                  name: 'legendary_windows_x64.exe',
                  browser_download_url: `https://github.com/legendary-gl/legendary/releases/download/${activeTag}/legendary_windows_x64.exe`,
                  digest: sha256(buf)
                }
              ]
            })
          )
        }
        if (url.includes('/0.21.1/legendary_windows_x64.exe')) {
          return Promise.resolve(makeBinaryResponse(bin0211))
        }
        if (url.includes('/0.21.2/legendary_windows_x64.exe')) {
          return Promise.resolve(makeBinaryResponse(bin0212))
        }
        return Promise.resolve(
          makeJsonResponse({ tag_name: 'v1.0.0', assets: [] })
        )
      })

      const verifyMock = jest.fn(() =>
        Promise.resolve({
          ok: true,
          output: `legendary version "${activeTag}"`
        })
      )

      initializeStoreRunners(
        tempDir,
        {
          getBundledReleaseTagsPath: () => releaseTagsFile,
          getBundledBinaryPath: (id) => join(tempDir, 'bundled', `${id}.exe`),
          fetchImpl: fetchMock as unknown as typeof fetch,
          verifyBinaryImpl: verifyMock,
          platform: 'win32',
          arch: 'x64',
          minBinaryBytes: 10
        },
        { skipBackgroundSchedule: true }
      )

      // Inicialmente usa empacotado
      expect(getManagedStoreRunnerPath('legendary')).toBeUndefined()
      let state = await storeRunnerAction({ type: 'check', id: 'legendary' })
      let leg = state.runners.find((r) => r.id === 'legendary')!
      expect(leg.installedVersion).toBe('0.21.0')
      expect(leg.latestVersion).toBe('0.21.1')
      expect(leg.updateAvailable).toBe(true)

      // Atualiza para 0.21.1
      state = await storeRunnerAction({ type: 'update', id: 'legendary' })
      leg = state.runners.find((r) => r.id === 'legendary')!
      expect(leg.source).toBe('managed')
      expect(leg.installedVersion).toBe('0.21.1')
      expect(leg.previousVersion).toBe('0.21.0')
      expect(leg.updateAvailable).toBe(false)
      const path0211 = getManagedStoreRunnerPath('legendary')
      expect(path0211).toBeTruthy()
      expect(existsSync(path0211!)).toBe(true)
      expect(verifyMock).toHaveBeenCalledTimes(1)

      // Atualiza novamente para 0.21.2
      activeTag = '0.21.2'
      state = await storeRunnerAction({ type: 'update', id: 'legendary' })
      leg = state.runners.find((r) => r.id === 'legendary')!
      expect(leg.installedVersion).toBe('0.21.2')
      expect(leg.previousVersion).toBe('0.21.1')
      const path0212 = getManagedStoreRunnerPath('legendary')
      expect(path0212).not.toBe(path0211)

      // Primeiro rollback volta para 0.21.1
      state = await storeRunnerAction({ type: 'rollback', id: 'legendary' })
      leg = state.runners.find((r) => r.id === 'legendary')!
      expect(leg.source).toBe('managed')
      expect(leg.installedVersion).toBe('0.21.1')
      expect(leg.previousVersion).toBe('0.21.0')
      expect(getManagedStoreRunnerPath('legendary')).toBe(path0211)

      // Auto-check em background não deve forçar 0.21.2 de volta (skippedVersion)
      await runStoreRunnersBackgroundCheck({ force: true, autoApply: true })
      leg = getStoreRunnersState().runners.find((r) => r.id === 'legendary')!
      expect(leg.installedVersion).toBe('0.21.1')

      // Segundo rollback volta para o empacotado 0.21.0
      state = await storeRunnerAction({ type: 'rollback', id: 'legendary' })
      leg = state.runners.find((r) => r.id === 'legendary')!
      expect(leg.source).toBe('bundled')
      expect(leg.installedVersion).toBe('0.21.0')
      expect(getManagedStoreRunnerPath('legendary')).toBeUndefined()
    })

    test('rejects corrupted SHA-256 and failing --version without touching active binary', async () => {
      const badBuf = Buffer.from('corrupted-binary-data-1234567890')
      const fetchMock = jest.fn((input: RequestInfo | URL) => {
        const url = requestUrl(input)
        if (url.includes('releases/latest')) {
          return Promise.resolve(
            makeJsonResponse({
              tag_name: 'v1.4.2',
              assets: [
                {
                  name: 'gogdl_windows_x86_64.exe',
                  browser_download_url:
                    'https://github.com/Heroic-Games-Launcher/heroic-gogdl/releases/download/v1.4.2/gogdl_windows_x86_64.exe',
                  digest:
                    'sha256:0000000000000000000000000000000000000000000000000000000000000000'
                }
              ]
            })
          )
        }
        return Promise.resolve(makeBinaryResponse(badBuf))
      })

      initializeStoreRunners(
        tempDir,
        {
          getBundledReleaseTagsPath: () => releaseTagsFile,
          getBundledBinaryPath: (id) => join(tempDir, 'bundled', `${id}.exe`),
          fetchImpl: fetchMock as unknown as typeof fetch,
          verifyBinaryImpl: () => Promise.resolve({ ok: true, output: '1.4.2' }),
          platform: 'win32',
          arch: 'x64',
          minBinaryBytes: 10
        },
        { skipBackgroundSchedule: true }
      )

      await expect(
        storeRunnerAction({ type: 'update', id: 'gogdl' })
      ).rejects.toThrow(/SHA-256/i)
      expect(getManagedStoreRunnerPath('gogdl')).toBeUndefined()

      // Agora SHA válido, mas --version falha
      const fetchGoodSha = jest.fn((input: RequestInfo | URL) => {
        const url = requestUrl(input)
        if (url.includes('releases/latest')) {
          return Promise.resolve(
            makeJsonResponse({
              tag_name: 'v1.4.2',
              assets: [
                {
                  name: 'gogdl_windows_x86_64.exe',
                  browser_download_url:
                    'https://github.com/Heroic-Games-Launcher/heroic-gogdl/releases/download/v1.4.2/gogdl_windows_x86_64.exe',
                  digest: sha256(badBuf)
                }
              ]
            })
          )
        }
        return Promise.resolve(makeBinaryResponse(badBuf))
      })

      initializeStoreRunners(
        tempDir,
        {
          getBundledReleaseTagsPath: () => releaseTagsFile,
          getBundledBinaryPath: (id) => join(tempDir, 'bundled', `${id}.exe`),
          fetchImpl: fetchGoodSha as unknown as typeof fetch,
          verifyBinaryImpl: () =>
            Promise.resolve({
              ok: false,
              error: 'exit code 1'
            }),
          platform: 'win32',
          arch: 'x64',
          minBinaryBytes: 10
        },
        { skipBackgroundSchedule: true }
      )

      await expect(
        storeRunnerAction({ type: 'update', id: 'gogdl' })
      ).rejects.toThrow(/--version/i)
      expect(getManagedStoreRunnerPath('gogdl')).toBeUndefined()
      expect(existsSync(join(tempDir, 'store-runners', 'gogdl', 'v1.4.2'))).toBe(
        false
      )
    })

    test('blocks update and rollback while an active download for that store is running', async () => {
      let activeRunner: string | null = 'gog'
      const binComet = Buffer.from('MZ-fake-comet-0.4.1-binary')

      const fetchMock = jest.fn((input: RequestInfo | URL) => {
        const url = requestUrl(input)
        if (url.includes('imLinguin/comet/releases/latest')) {
          return Promise.resolve(
            makeJsonResponse({
              tag_name: 'v0.4.1',
              assets: [
                {
                  name: 'comet-x86_64-pc-windows-msvc.exe',
                  browser_download_url:
                    'https://github.com/imLinguin/comet/releases/download/v0.4.1/comet-x86_64-pc-windows-msvc.exe',
                  digest: sha256(binComet)
                }
              ]
            })
          )
        }
        return Promise.resolve(makeBinaryResponse(binComet))
      })

      initializeStoreRunners(
        tempDir,
        {
          getBundledReleaseTagsPath: () => releaseTagsFile,
          getBundledBinaryPath: (id) => join(tempDir, 'bundled', `${id}.exe`),
          getActiveDownloadRunner: () => activeRunner,
          fetchImpl: fetchMock as unknown as typeof fetch,
          verifyBinaryImpl: () =>
            Promise.resolve({ ok: true, output: 'comet 0.4.1' }),
          platform: 'win32',
          arch: 'x64',
          minBinaryBytes: 10
        },
        { skipBackgroundSchedule: true }
      )

      // Com download GOG ativo, tanto gogdl quanto comet ficam protegidos
      await expect(
        storeRunnerAction({ type: 'update', id: 'comet' })
      ).rejects.toThrow(/download ativo/i)
      expect(getManagedStoreRunnerPath('comet')).toBeUndefined()

      // Quando o download termina, atualização ocorre normalmente
      activeRunner = null
      const updated = await storeRunnerAction({ type: 'update', id: 'comet' })
      expect(
        updated.runners.find((r) => r.id === 'comet')?.installedVersion
      ).toBe('v0.4.1')

      // Se um novo download GOG iniciar, rollback também é bloqueado
      activeRunner = 'gog'
      await expect(
        storeRunnerAction({ type: 'rollback', id: 'comet' })
      ).rejects.toThrow(/download ativo/i)
    })

    test('respects custom binary override and automatically prefers newer bundled binary', async () => {
      const binGogdl = Buffer.from('MZ-fake-gogdl-1.4.2-binary')
      const fetchMock = jest.fn((input: RequestInfo | URL) => {
        const url = requestUrl(input)
        if (url.includes('releases/latest')) {
          return Promise.resolve(
            makeJsonResponse({
              tag_name: 'v1.4.2',
              assets: [
                {
                  name: 'gogdl_windows_x86_64.exe',
                  browser_download_url:
                    'https://github.com/Heroic-Games-Launcher/heroic-gogdl/releases/download/v1.4.2/gogdl_windows_x86_64.exe',
                  digest: sha256(binGogdl)
                }
              ]
            })
          )
        }
        return Promise.resolve(makeBinaryResponse(binGogdl))
      })

      let customNile: string | undefined = 'C:\\custom\\nile.exe'

      initializeStoreRunners(
        tempDir,
        {
          getBundledReleaseTagsPath: () => releaseTagsFile,
          getBundledBinaryPath: (id) => join(tempDir, 'bundled', `${id}.exe`),
          getCustomBinaryPath: (id) => (id === 'nile' ? customNile : undefined),
          fetchImpl: fetchMock as unknown as typeof fetch,
          verifyBinaryImpl: () => Promise.resolve({ ok: true, output: '1.4.2' }),
          platform: 'win32',
          arch: 'x64',
          minBinaryBytes: 10
        },
        { skipBackgroundSchedule: true }
      )

      expect(
        getStoreRunnersState().runners.find((r) => r.id === 'nile')?.source
      ).toBe('custom')
      await expect(
        storeRunnerAction({ type: 'update', id: 'nile' })
      ).rejects.toThrow(/personalizado/i)

      // Atualiza gogdl para v1.4.2 gerenciado
      await storeRunnerAction({ type: 'update', id: 'gogdl' })
      expect(getManagedStoreRunnerPath('gogdl')).toBeTruthy()

      // Simula uma nova versão do Ghost trazendo gogdl v1.5.0 empacotado
      writeFileSync(
        releaseTagsFile,
        JSON.stringify({
          gogdl: 'v1.5.0',
          legendary: '0.21.0',
          nile: 'v1.2.0',
          comet: 'v0.2.0'
        }),
        'utf8'
      )
      customNile = undefined
      initializeStoreRunners(
        tempDir,
        {
          getBundledReleaseTagsPath: () => releaseTagsFile,
          getBundledBinaryPath: (id) => join(tempDir, 'bundled', `${id}.exe`),
          fetchImpl: fetchMock as unknown as typeof fetch,
          verifyBinaryImpl: () => Promise.resolve({ ok: true, output: '1.4.2' }),
          platform: 'win32',
          arch: 'x64',
          minBinaryBytes: 10
        },
        { skipBackgroundSchedule: true }
      )

      expect(getManagedStoreRunnerPath('gogdl')).toBeUndefined()
      const gogdlStatus = getStoreRunnersState().runners.find(
        (r) => r.id === 'gogdl'
      )!
      expect(gogdlStatus.source).toBe('bundled')
      expect(gogdlStatus.installedVersion).toBe('v1.5.0')
    })

    test('automatic background check upgrades compatible runners and flags major-blocked releases', async () => {
      const binLeg = Buffer.from('MZ-legendary-0.21.1')
      const binComet = Buffer.from('MZ-comet-0.4.1')

      const fetchMock = jest.fn((input: RequestInfo | URL) => {
        const url = requestUrl(input)
        if (url.includes('heroic-gogdl/releases/latest')) {
          return Promise.resolve(
            makeJsonResponse({ tag_name: 'v1.4.1', assets: [] })
          )
        }
        if (url.includes('legendary/releases/latest')) {
          return Promise.resolve(
            makeJsonResponse({
              tag_name: '0.21.1',
              assets: [
                {
                  name: 'legendary_windows_x64.exe',
                  browser_download_url:
                    'https://github.com/legendary-gl/legendary/releases/download/0.21.1/legendary_windows_x64.exe',
                  digest: sha256(binLeg)
                }
              ]
            })
          )
        }
        if (url.includes('nile/releases/latest')) {
          return Promise.resolve(
            makeJsonResponse({ tag_name: 'v2.0.0', assets: [] })
          )
        }
        if (url.includes('comet/releases/latest')) {
          return Promise.resolve(
            makeJsonResponse({
              tag_name: 'v0.4.1',
              assets: [
                {
                  name: 'comet-x86_64-pc-windows-msvc.exe',
                  browser_download_url:
                    'https://github.com/imLinguin/comet/releases/download/v0.4.1/comet-x86_64-pc-windows-msvc.exe',
                  digest: sha256(binComet)
                }
              ]
            })
          )
        }
        if (url.includes('legendary_windows_x64.exe')) {
          return Promise.resolve(makeBinaryResponse(binLeg))
        }
        return Promise.resolve(makeBinaryResponse(binComet))
      })

      initializeStoreRunners(
        tempDir,
        {
          getBundledReleaseTagsPath: () => releaseTagsFile,
          getBundledBinaryPath: (id) => join(tempDir, 'bundled', `${id}.exe`),
          fetchImpl: fetchMock as unknown as typeof fetch,
          verifyBinaryImpl: () => Promise.resolve({ ok: true, output: 'ok' }),
          platform: 'win32',
          arch: 'x64',
          minBinaryBytes: 10
        },
        { skipBackgroundSchedule: true }
      )

      const state = await runStoreRunnersBackgroundCheck({
        force: true,
        autoApply: true
      })

      expect(state.runners.find((r) => r.id === 'gogdl')?.source).toBe(
        'bundled'
      )
      expect(
        state.runners.find((r) => r.id === 'legendary')?.installedVersion
      ).toBe('0.21.1')
      expect(
        state.runners.find((r) => r.id === 'comet')?.installedVersion
      ).toBe('v0.4.1')
      const nile = state.runners.find((r) => r.id === 'nile')!
      expect(nile.source).toBe('bundled')
      expect(nile.latestMajorBlocked).toBe('v2.0.0')
      expect(nile.updateAvailable).toBe(false)
    })
  })
})
