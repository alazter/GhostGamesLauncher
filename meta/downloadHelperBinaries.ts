import { createWriteStream } from 'fs'
import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile
} from 'fs/promises'
import { dirname, join } from 'path'
import { Readable } from 'stream'
import { finished } from 'stream/promises'
import { crc32, inflateRawSync } from 'zlib'
import { setGlobalDispatcher, ProxyAgent } from 'undici'

type SupportedPlatform = 'win32' | 'darwin' | 'linux'
type StoreRunnerBinary = 'legendary' | 'gogdl' | 'nile' | 'comet'
type DownloadedBinary = StoreRunnerBinary | 'epic-integration'

const PINNED_RELEASE_TAGS: Record<DownloadedBinary, string> = {
  legendary: '0.21.1',
  gogdl: 'v1.4.1',
  nile: 'v1.2.0',
  comet: 'v0.4.1',
  'epic-integration': 'v0.4'
}

const STORE_RUNNER_REPOS: Record<StoreRunnerBinary, string> = {
  legendary: 'legendary-gl/legendary',
  gogdl: 'Heroic-Games-Launcher/heroic-gogdl',
  nile: 'imLinguin/nile',
  comet: 'imLinguin/comet'
}

type AssetMap = Record<'x64' | 'arm64', Partial<Record<SupportedPlatform, string>>>

const RUNNER_ASSET_MAPS: Record<StoreRunnerBinary, AssetMap> = {
  legendary: {
    x64: {
      linux: 'legendary_linux_x64',
      darwin: 'legendary_macOS_x64',
      win32: 'legendary_windows_x64.exe'
    },
    arm64: {
      linux: 'legendary_linux_arm64',
      darwin: 'legendary_macOS_arm64',
      win32: 'legendary_windows_arm64.exe'
    }
  },
  gogdl: {
    x64: {
      linux: 'gogdl_linux_x86_64',
      darwin: 'gogdl_macos_x86_64',
      win32: 'gogdl_windows_x86_64.exe'
    },
    arm64: {
      linux: 'gogdl_linux_arm64',
      darwin: 'gogdl_macos_arm64',
      win32: 'gogdl_windows_arm64.exe'
    }
  },
  nile: {
    x64: {
      linux: 'nile_linux_x86_64',
      darwin: 'nile_macOS_x86_64',
      win32: 'nile_windows_x86_64.exe'
    },
    arm64: {
      linux: 'nile_linux_arm64',
      darwin: 'nile_macOS_arm64'
    }
  },
  comet: {
    x64: {
      linux: 'comet-x86_64-unknown-linux-gnu',
      darwin: 'comet-x86_64-apple-darwin',
      win32: 'comet-x86_64-pc-windows-msvc.exe'
    },
    arm64: {
      darwin: 'comet-aarch64-apple-darwin',
      linux: 'comet-aarch64-unknown-linux-gnu',
      win32: 'comet-aarch64-pc-windows-msvc.exe'
    }
  }
}

const pathExistsNonEmpty = async (filePath: string): Promise<boolean> =>
  stat(filePath).then(
    (info) => info.isFile() && info.size > 0,
    () => false
  )

const dirExists = async (dirPath: string): Promise<boolean> =>
  stat(dirPath).then(
    (info) => info.isDirectory(),
    () => false
  )

function parseSemver(tag?: string): [number, number, number] | null {
  if (!tag) return null
  const match = tag.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)(?:\.(\d+))?/)
  if (!match) return null
  return [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    match[3] ? Number.parseInt(match[3], 10) : 0
  ]
}

function isNewerCompatibleTag(pinnedTag: string, candidateTag: string): boolean {
  const pinned = parseSemver(pinnedTag)
  const candidate = parseSemver(candidateTag)
  if (!pinned || !candidate) return false
  // Bloqueia saltos automáticos de major version
  if (candidate[0] !== pinned[0]) return false
  if (candidate[1] !== pinned[1]) return candidate[1] > pinned[1]
  return candidate[2] > pinned[2]
}

function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'GhostBinaryUpdater/1.0'
  }
  const token = process.env['GITHUB_TOKEN'] || process.env['GH_TOKEN']
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }
  return headers
}

interface ResolvedAssetMap {
  tag: string
  assets: AssetMap
  cometDummyMode?: 'zip' | 'exe'
}

async function resolveLatestCompatibleRunner(
  runner: StoreRunnerBinary
): Promise<ResolvedAssetMap> {
  const pinnedTag = PINNED_RELEASE_TAGS[runner]
  const fallbackAssets = RUNNER_ASSET_MAPS[runner]

  if (process.env['SKIP_LATEST_RUNNER_CHECK'] === '1') {
    return { tag: pinnedTag, assets: fallbackAssets, cometDummyMode: 'zip' }
  }

  try {
    const repo = STORE_RUNNER_REPOS[runner]
    const response = await fetch(
      `https://api.github.com/repos/${repo}/releases/latest`,
      {
        headers: githubHeaders(),
        signal: AbortSignal.timeout(8000)
      }
    )
    if (!response.ok) {
      return { tag: pinnedTag, assets: fallbackAssets, cometDummyMode: 'zip' }
    }
    const release = (await response.json()) as {
      tag_name?: string
      draft?: boolean
      prerelease?: boolean
      assets?: Array<{ name?: string }>
    }
    const latestTag = (release.tag_name || '').trim()
    if (!latestTag || release.draft || release.prerelease) {
      return { tag: pinnedTag, assets: fallbackAssets, cometDummyMode: 'zip' }
    }

    if (!isNewerCompatibleTag(pinnedTag, latestTag)) {
      return { tag: pinnedTag, assets: fallbackAssets, cometDummyMode: 'zip' }
    }

    const availableByLower = new Map(
      (release.assets || [])
        .filter((a): a is { name: string } => Boolean(a?.name))
        .map((a) => [a.name.toLowerCase(), a.name])
    )

    // Valida que todos os assets esperados existem na nova release (case-insensitive)
    const matchedAssets: AssetMap = { x64: {}, arm64: {} }
    for (const arch of ['x64', 'arm64'] as const) {
      for (const [platform, expectedName] of Object.entries(
        fallbackAssets[arch]
      )) {
        if (!expectedName) continue
        const found = availableByLower.get(expectedName.toLowerCase())
        if (!found) {
          console.warn(
            `[helper-binaries] Release ${latestTag} de ${runner} sem asset ${expectedName}; mantendo ${pinnedTag}.`
          )
          return {
            tag: pinnedTag,
            assets: fallbackAssets,
            cometDummyMode: 'zip'
          }
        }
        matchedAssets[arch][platform as SupportedPlatform] = found
      }
    }

    let cometDummyMode: 'zip' | 'exe' | undefined
    if (runner === 'comet') {
      if (availableByLower.has('dummy-service.zip')) {
        cometDummyMode = 'zip'
      } else if (availableByLower.has('galaxycommunication-dummy.exe')) {
        cometDummyMode = 'exe'
      } else {
        console.warn(
          `[helper-binaries] Release ${latestTag} de comet sem dummy-service; mantendo ${pinnedTag}.`
        )
        return { tag: pinnedTag, assets: fallbackAssets, cometDummyMode: 'zip' }
      }
    }

    console.log(
      `[helper-binaries] Nova versão compatível detectada para ${runner}: ${pinnedTag} -> ${latestTag}`
    )
    return { tag: latestTag, assets: matchedAssets, cometDummyMode }
  } catch {
    return { tag: pinnedTag, assets: fallbackAssets, cometDummyMode: 'zip' }
  }
}

async function downloadFile(url: string, dst: string) {
  const response = await fetch(url, {
    keepalive: true,
    headers: {
      'User-Agent': 'GhostBinaryUpdater/1.0'
    }
  })
  if (response.status !== 200 || !response.body) {
    throw Error(`Failed to download ${url}: ${response.status}`)
  }
  await mkdir(dirname(dst), { recursive: true })
  const tmpDst = `${dst}.download-${process.pid}.tmp`
  try {
    const fileStream = createWriteStream(tmpDst, { flags: 'w' })
    await finished(
      Readable.fromWeb(
        response.body as unknown as Parameters<typeof Readable.fromWeb>[0]
      ).pipe(fileStream)
    )
    await rename(tmpDst, dst)
  } catch (error) {
    await rm(tmpDst, { force: true })
    throw error
  }
}

async function downloadAsset(
  binaryName: string,
  repo: string,
  tagName: string,
  arch: string,
  platform: SupportedPlatform,
  filename: string
) {
  const url = `https://github.com/${repo}/releases/download/${tagName}/${filename}`
  console.log('Downloading', binaryName, 'for', platform, arch, 'from', url)

  const exeFilename = binaryName + (platform === 'win32' ? '.exe' : '')
  const exePath = join('public', 'bin', arch, platform, exeFilename)
  await downloadFile(url, exePath)

  console.log('Done downloading', binaryName, 'for', platform, arch)

  if (platform !== 'win32') {
    await chmod(exePath, '755')
  }
}

async function downloadGithubAssets(
  binaryName: string,
  repo: string,
  tagName: string,
  assetNames: AssetMap
) {
  const downloadPromises = Object.entries(assetNames).map(
    async ([arch, platformFilenameMap]) =>
      Promise.all(
        Object.entries(platformFilenameMap).map(([platform, filename]) => {
          if (!filename) return Promise.resolve()
          return downloadAsset(
            binaryName,
            repo,
            tagName,
            arch,
            platform as SupportedPlatform,
            filename
          )
        })
      )
  )

  return Promise.all(downloadPromises)
}

/**
 * Extrai um arquivo específico de um ZIP em memória sem depender de `extract-zip`
 * (que pode travar em Node 26+), validando método, tamanho e CRC32.
 */
function extractFileFromZipBuffer(
  zipBuffer: Buffer,
  targetFilename: string
): Buffer {
  const eocdSig = Buffer.from([0x50, 0x4b, 0x05, 0x06])
  const eocdOffset = zipBuffer.lastIndexOf(eocdSig)
  if (eocdOffset < 0) {
    throw new Error('ZIP inválido: cabeçalho EOCD não encontrado.')
  }
  const entryCount = zipBuffer.readUInt16LE(eocdOffset + 10)
  let cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16)
  const wantedLower = targetFilename.toLowerCase()

  for (let i = 0; i < entryCount; i++) {
    if (zipBuffer.readUInt32LE(cdOffset) !== 0x02014b50) {
      throw new Error('ZIP inválido: entrada Central Directory corrompida.')
    }
    const method = zipBuffer.readUInt16LE(cdOffset + 10)
    const expectedCrc = zipBuffer.readUInt32LE(cdOffset + 16)
    const compressedSize = zipBuffer.readUInt32LE(cdOffset + 20)
    const uncompressedSize = zipBuffer.readUInt32LE(cdOffset + 24)
    const nameLen = zipBuffer.readUInt16LE(cdOffset + 28)
    const extraLen = zipBuffer.readUInt16LE(cdOffset + 30)
    const commentLen = zipBuffer.readUInt16LE(cdOffset + 32)
    const localHeaderOffset = zipBuffer.readUInt32LE(cdOffset + 42)
    const entryName = zipBuffer.toString(
      'utf8',
      cdOffset + 46,
      cdOffset + 46 + nameLen
    )
    cdOffset += 46 + nameLen + extraLen + commentLen

    const normalized = entryName.replace(/\\/g, '/').split('/').pop() || ''
    if (normalized.toLowerCase() !== wantedLower) continue

    if (zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`ZIP inválido: local header corrompido para ${entryName}.`)
    }
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const compressedData = zipBuffer.subarray(
      dataStart,
      dataStart + compressedSize
    )

    let output: Buffer
    if (method === 0) {
      output = Buffer.from(compressedData)
    } else if (method === 8) {
      output = inflateRawSync(compressedData)
    } else {
      throw new Error(`Método de compressão ZIP não suportado (${method}).`)
    }

    if (output.length !== uncompressedSize) {
      throw new Error(
        `Tamanho extraído inválido para ${entryName}: esperado ${uncompressedSize}, obtido ${output.length}.`
      )
    }
    if (typeof crc32 === 'function' && crc32(output) !== expectedCrc) {
      throw new Error(`Falha de CRC32 ao extrair ${entryName}.`)
    }
    return output
  }

  throw new Error(`Arquivo ${targetFilename} não encontrado no ZIP.`)
}

async function downloadGalaxyCommunicationDummy(
  tagName: string,
  mode: 'zip' | 'exe' = 'zip'
) {
  if (mode === 'exe') {
    return downloadGithubAssets(
      'GalaxyCommunication',
      'imLinguin/comet',
      tagName,
      {
        x64: { win32: 'GalaxyCommunication-dummy.exe' },
        arm64: {}
      }
    )
  }

  const url = `https://github.com/imLinguin/comet/releases/download/${tagName}/dummy-service.zip`
  console.log('Downloading GalaxyCommunication dummy service from', url)

  const response = await fetch(url, {
    keepalive: true,
    headers: {
      'User-Agent': 'GhostBinaryUpdater/1.0'
    }
  })
  if (response.status !== 200) {
    throw new Error(`Failed to download ${url}: ${response.status}`)
  }

  const zipBuffer = Buffer.from(await response.arrayBuffer())
  const exeData = extractFileFromZipBuffer(zipBuffer, 'GalaxyCommunication.exe')

  const exePath = join(
    'public',
    'bin',
    'x64',
    'win32',
    'GalaxyCommunication.exe'
  )
  await mkdir(dirname(exePath), { recursive: true })
  const tmpExe = `${exePath}.download-${process.pid}.tmp`
  try {
    await writeFile(tmpExe, exeData)
    await rename(tmpExe, exePath)
  } catch (error) {
    await rm(tmpExe, { force: true })
    throw error
  }
  console.log('Done downloading GalaxyCommunication dummy service')
}

function expectedPathsForRunner(runner: DownloadedBinary): string[] {
  if (runner === 'epic-integration') {
    return [join('public', 'bin', 'x64', 'win32', 'EpicGamesLauncher.exe')]
  }
  const paths: string[] = []
  const assets = RUNNER_ASSET_MAPS[runner]
  for (const arch of ['x64', 'arm64'] as const) {
    for (const [platform, filename] of Object.entries(assets[arch])) {
      if (!filename) continue
      const exeName = runner + (platform === 'win32' ? '.exe' : '')
      paths.push(join('public', 'bin', arch, platform, exeName))
    }
  }
  if (runner === 'comet') {
    paths.push(join('public', 'bin', 'x64', 'win32', 'GalaxyCommunication.exe'))
  }
  return paths
}

async function allExpectedFilesExist(runner: DownloadedBinary): Promise<boolean> {
  const paths = expectedPathsForRunner(runner)
  const checks = await Promise.all(paths.map((p) => pathExistsNonEmpty(p)))
  return checks.every(Boolean)
}

async function readStoredTags(): Promise<
  Partial<Record<DownloadedBinary, string>>
> {
  for (const file of [
    join('public', 'bin', 'release_tags.json'),
    join('public', 'bin', '.release_tags')
  ]) {
    try {
      const content = await readFile(file, 'utf-8')
      return JSON.parse(content) as Partial<Record<DownloadedBinary, string>>
    } catch {
      // tenta o próximo arquivo
    }
  }
  return {}
}

async function storeDownloadedTags(tags: Record<DownloadedBinary, string>) {
  const payload = JSON.stringify(tags)
  await writeFile(join('public', 'bin', '.release_tags'), payload, 'utf-8')
  await writeFile(join('public', 'bin', 'release_tags.json'), payload, 'utf-8')
}

async function downloadEpicIntegration(tagName: string) {
  return downloadGithubAssets(
    'EpicGamesLauncher',
    'Etaash-mathamsetty/heroic-epic-integration',
    tagName,
    {
      x64: {
        win32: 'EpicGamesLauncher.exe'
      },
      arm64: {}
    }
  )
}

async function main() {
  const proxyUri = process.env['HTTPS_PROXY']
  if (proxyUri) {
    console.log(`Using proxy: ${proxyUri}`)
    const proxyAgent = new ProxyAgent(proxyUri)
    setGlobalDispatcher(proxyAgent)
  }

  if (!(await dirExists('public/bin'))) {
    console.error('public/bin not found, are you in the source root?')
    process.exitCode = 1
    return
  }

  const [legendaryResolved, gogdlResolved, nileResolved, cometResolved] =
    await Promise.all([
      resolveLatestCompatibleRunner('legendary'),
      resolveLatestCompatibleRunner('gogdl'),
      resolveLatestCompatibleRunner('nile'),
      resolveLatestCompatibleRunner('comet')
    ])

  const targetTags: Record<DownloadedBinary, string> = {
    legendary: legendaryResolved.tag,
    gogdl: gogdlResolved.tag,
    nile: nileResolved.tag,
    comet: cometResolved.tag,
    'epic-integration': PINNED_RELEASE_TAGS['epic-integration']
  }

  const storedTags = await readStoredTags()
  const binariesToDownload: DownloadedBinary[] = []

  for (const runner of Object.keys(targetTags) as DownloadedBinary[]) {
    const tagMatches = storedTags[runner] === targetTags[runner]
    const filesReady = await allExpectedFilesExist(runner)
    if (!tagMatches || !filesReady) {
      binariesToDownload.push(runner)
    }
  }

  if (!binariesToDownload.length) {
    // Garante que tanto .release_tags quanto release_tags.json existem em sincronia
    await storeDownloadedTags(targetTags)
    console.log('Nothing to download, all 4 store runners + helpers are up-to-date:', targetTags)
    return
  }

  console.log('Downloading helper binaries:', binariesToDownload, targetTags)
  const promisesToAwait: Promise<unknown>[] = []

  if (binariesToDownload.includes('legendary')) {
    promisesToAwait.push(
      downloadGithubAssets(
        'legendary',
        STORE_RUNNER_REPOS.legendary,
        legendaryResolved.tag,
        legendaryResolved.assets
      )
    )
  }
  if (binariesToDownload.includes('gogdl')) {
    promisesToAwait.push(
      downloadGithubAssets(
        'gogdl',
        STORE_RUNNER_REPOS.gogdl,
        gogdlResolved.tag,
        gogdlResolved.assets
      )
    )
  }
  if (binariesToDownload.includes('nile')) {
    promisesToAwait.push(
      downloadGithubAssets(
        'nile',
        STORE_RUNNER_REPOS.nile,
        nileResolved.tag,
        nileResolved.assets
      )
    )
  }
  if (binariesToDownload.includes('comet')) {
    promisesToAwait.push(
      Promise.all([
        downloadGalaxyCommunicationDummy(
          cometResolved.tag,
          cometResolved.cometDummyMode
        ),
        downloadGithubAssets(
          'comet',
          STORE_RUNNER_REPOS.comet,
          cometResolved.tag,
          cometResolved.assets
        )
      ])
    )
  }
  if (binariesToDownload.includes('epic-integration')) {
    promisesToAwait.push(
      downloadEpicIntegration(targetTags['epic-integration'])
    )
  }

  await Promise.all(promisesToAwait)
  await storeDownloadedTags(targetTags)
  console.log('All store runners downloaded and verified:', targetTags)
}

main().catch((error) => {
  console.error('[helper-binaries] Fatal error:', error)
  process.exit(1)
})
