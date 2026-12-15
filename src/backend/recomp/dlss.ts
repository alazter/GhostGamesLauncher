/**
 * NVIDIA DLSS para os recomps que pedem (entrada "nvidia.dlss" / nvngx_dlss.dll). O arquivo vem só do GitHub
 * oficial da NVIDIA (repositório NVIDIA/DLSS, licença NVIDIA RTX SDKs), por HTTPS com verificação normal, e só é
 * aceito com a assinatura digital válida da NVIDIA Corporation. Fica uma cópia para todos os recomps, com o SHA-256
 * anotado, em <dados do Ghost>/recomp/runtimes/nvidia-dlss.
 */
import { execFile } from 'child_process'
import { createHash } from 'crypto'
import { existsSync } from 'graceful-fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'fs/promises'
import { join } from 'path'
import { isNvidiaRtx } from './recompExtras'

export const DLSS_SOURCE =
  'https://raw.githubusercontent.com/NVIDIA/DLSS/main/lib/Windows_x86_64/rel/nvngx_dlss.dll'
export const DLSS_LICENSE =
  'https://github.com/NVIDIA/DLSS/blob/main/LICENSE.txt'

export interface DlssFile {
  file: string
  sha256: string
  size: number
  version?: string
  signer: string
  source: string
  downloadedAt: string
}

const run = (command: string, args: string[]) =>
  new Promise<string>((done, fail) =>
    execFile(
      command,
      args,
      { windowsHide: true, timeout: 60_000 },
      (error, stdout) =>
        error ? fail(new Error(error.message)) : done(String(stdout))
    )
  )

/** Assinatura Authenticode do arquivo: "Valid|<assinante>|<versão>". */
export function parseSignature(output: string): {
  valid: boolean
  signer: string
  version?: string
} {
  const [status = '', signer = '', version = ''] = output.trim().split('|')
  return {
    valid:
      status.trim() === 'Valid' &&
      /\bO=NVIDIA Corporation\b|CN=NVIDIA Corporation\b/i.test(signer),
    signer: signer.trim(),
    version: version.trim() || undefined
  }
}

async function signature(file: string) {
  const script =
    '$s = Get-AuthenticodeSignature -LiteralPath $args[0]; ' +
    '$v = (Get-Item -LiteralPath $args[0]).VersionInfo.FileVersion; ' +
    'Write-Output ("{0}|{1}|{2}" -f $s.Status, $s.SignerCertificate.Subject, $v)'
  return parseSignature(
    await run('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `& { ${script} }`,
      file
    ])
  )
}

const sha256Of = async (file: string) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex')

/** O PC tem placa NVIDIA RTX? (nome da placa no Windows). */
export async function hasNvidiaRtx(): Promise<boolean> {
  if (process.platform !== 'win32') return false
  try {
    const names = await run('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '(Get-CimInstance Win32_VideoController).Name'
    ])
    return isNvidiaRtx(
      names
        .split(/\r?\n/)
        .filter(Boolean)
        .map((name) => ({ name }))
    )
  } catch {
    return false
  }
}

/**
 * O nvngx_dlss.dll conferido (baixa uma vez e reaproveita). Lança erro em português se o download falhar ou o
 * arquivo não vier assinado pela NVIDIA; nesse caso nada fica salvo.
 */
export async function ensureDlss(
  cacheRoot: string,
  signal?: AbortSignal
): Promise<DlssFile> {
  const folder = join(cacheRoot, 'nvidia-dlss')
  const file = join(folder, 'nvngx_dlss.dll')
  const metaFile = join(folder, 'nvngx_dlss.json')
  if (existsSync(file) && existsSync(metaFile)) {
    try {
      const meta = JSON.parse(await readFile(metaFile, 'utf8')) as DlssFile
      const size = (await stat(file)).size
      if (meta.size === size && meta.sha256 === (await sha256Of(file)))
        return { ...meta, file }
    } catch {
      // cópia estragada: baixa de novo
    }
  }
  await mkdir(folder, { recursive: true })
  const temp = `${file}.download`
  const response = await fetch(DLSS_SOURCE, {
    signal,
    headers: { 'User-Agent': 'GhostGamesLauncher' }
  })
  if (!response.ok)
    throw new Error(
      `Não consegui baixar o NVIDIA DLSS do GitHub da NVIDIA (HTTP ${response.status}).`
    )
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length < 1_000_000 || bytes.subarray(0, 2).toString() !== 'MZ')
    throw new Error('O arquivo do NVIDIA DLSS baixado não é uma DLL válida.')
  await writeFile(temp, bytes)
  const check = await signature(temp).catch(() => ({
    valid: false,
    signer: '',
    version: undefined
  }))
  if (!check.valid) {
    await rm(temp, { force: true })
    throw new Error(
      'O NVIDIA DLSS baixado não tem a assinatura digital válida da NVIDIA. Não instalei.'
    )
  }
  await rename(temp, file)
  const meta: DlssFile = {
    file,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
    version: check.version,
    signer: check.signer,
    source: DLSS_SOURCE,
    downloadedAt: new Date().toISOString()
  }
  await writeFile(metaFile, JSON.stringify(meta, null, 2))
  return meta
}
