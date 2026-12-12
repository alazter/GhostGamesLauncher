/**
 * Suporte nativo de compilação automática para o **Super Mario 3D Land Recompiled** (`Okxmir/super-mario-3d-land-recompiled`).
 *
 * O executável oficial `SM3DL-Launcher.exe` não oferece CLI `--prepare`, mas carrega o código-fonte
 * exato da versão no recurso embutido `GameSources.zip` e compila via `scripts/build_game.ps1 -Portable`.
 * O Ghost extrai esse recurso do próprio `SM3DL-Launcher.exe` instalado, executa `build_game.ps1`
 * sem janela reportando o progresso real das etapas e aponta o jogo final diretamente para
 * `LauncherData/Game/SuperMario3DLandRecompiled.exe`.
 */
import { spawn } from 'child_process'
import { existsSync } from 'graceful-fs'
import { mkdir, readFile, rm, writeFile } from 'fs/promises'
import { extname, join } from 'path'
import type { RecompEntry } from 'common/types/recomp'
import { read3dsHeader } from './roms'

export const SM3DL_RECOMP_ID = 'super-mario-3d-land-recompiled'
export const SM3DL_PREPARE_MARKER = '--ghost-sm3dl-prepare'
export const SM3DL_GAME_EXE_NAME = 'SuperMario3DLandRecompiled.exe'
export const SM3DL_REQUIRED_FILES = [
  SM3DL_GAME_EXE_NAME,
  'SDL3.dll',
  'SM3DL-EUR.cxi',
  'mii.romfs',
  'shared-font.bcfnt'
] as const

const PREPARE_IDLE_LIMIT_MS = 60 * 60 * 1000
const ANSI_COLORS = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')

export function sm3dlGameDir(installDir: string): string {
  return join(installDir, 'LauncherData', 'Game')
}

export function sm3dlGameExe(installDir: string): string {
  return join(sm3dlGameDir(installDir), SM3DL_GAME_EXE_NAME)
}

export function sm3dlSaveDir(installDir: string): string {
  return join(sm3dlGameDir(installDir), 'userdata')
}

export function isSm3dlBuilt(installDir: string): boolean {
  const dir = sm3dlGameDir(installDir)
  return SM3DL_REQUIRED_FILES.every((name) => existsSync(join(dir, name)))
}

export function isSm3dlInstallation(
  entryId: string,
  installDir?: string
): boolean {
  if (entryId === SM3DL_RECOMP_ID) return true
  return Boolean(
    installDir &&
      existsSync(join(installDir, 'SM3DL-Launcher.exe')) &&
      !existsSync(join(installDir, 'recomplauncher.json'))
  )
}

/**
 * Aplica a receita de preparo/lançamento automático do Ghost para o Super Mario 3D Land Recompiled
 * quando o catálogo ou a instalação ainda não trazem um `recomplauncher.json` próprio.
 */
export function applySm3dlRecipe(entry: RecompEntry): RecompEntry {
  if (entry.prepare) return entry
  return {
    ...entry,
    romHow: 'args',
    romExtensions: ['3ds', 'cci', 'cxi'],
    romLabel:
      entry.romLabel ||
      'Sua cópia descriptografada europeia de Super Mario 3D Land (CTR-P-AREP) em .3ds, .cci ou .cxi.',
    programs: [
      `LauncherData/Game/${SM3DL_GAME_EXE_NAME}`,
      'SM3DL-Launcher.exe'
    ],
    args: [],
    env: {
      ...entry.env,
      SM3DL_DATA_DIR: '{install}/LauncherData/Game/userdata',
      SM3DL_SAVE_DIR: '{install}/LauncherData/Game/userdata'
    },
    prepare: {
      programs: ['SM3DL-Launcher.exe'],
      args: [SM3DL_PREPARE_MARKER, '{input:game}'],
      env: {},
      label:
        'Compilando Super Mario 3D Land Recompiled a partir da sua ROM europeia…',
      done: [`{install}/LauncherData/Game/${SM3DL_GAME_EXE_NAME}`]
    }
  }
}

function powershellExe(): string {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows'
  const candidate = join(
    sysRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  return existsSync(candidate) ? candidate : 'powershell.exe'
}

function stageProgress(
  line: string
): { fraction: number; message: string } | undefined {
  const match = /^Build stage:\s*(.+)$/i.exec(line.trim())
  if (!match) return undefined
  const stage = match[1].trim().toLowerCase()
  if (stage.includes('dependenc'))
    return {
      fraction: 0.15,
      message: 'Preparando ferramentas portáteis de compilação…'
    }
  if (stage.includes('resource'))
    return { fraction: 0.3, message: 'Extraindo recursos do cartucho 3DS…' }
  if (stage.includes('compil'))
    return {
      fraction: 0.45,
      message: 'Compilando o jogo nativo (pode levar alguns minutos)…'
    }
  if (stage.includes('test'))
    return { fraction: 0.85, message: 'Conferindo a compilação…' }
  if (stage.includes('writing') || stage.includes('packag'))
    return { fraction: 0.94, message: 'Gravando os arquivos finais do jogo…' }
  return undefined
}

async function runPowerShell(
  args: string[],
  cwd: string,
  onLine?: (line: string) => void
): Promise<void> {
  const lines: string[] = []
  await new Promise<void>((resolve, reject) => {
    const child = spawn(powershellExe(), args, {
      cwd,
      env: { ...process.env, PSModulePath: '' },
      windowsHide: true
    })
    let idle: ReturnType<typeof setTimeout>
    const touch = () => {
      clearTimeout(idle)
      idle = setTimeout(() => {
        child.kill()
        reject(
          new Error(
            'A compilação ficou uma hora sem responder e foi interrompida.'
          )
        )
      }, PREPARE_IDLE_LIMIT_MS)
    }
    touch()
    const read = (chunk: Buffer) => {
      touch()
      for (const raw of chunk.toString('utf8').split(/\r?\n/)) {
        const line = raw.replace(ANSI_COLORS, '').trim()
        if (!line) continue
        onLine?.(line)
        lines.push(line)
        if (lines.length > 15) lines.shift()
      }
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.on('error', (error) => {
      clearTimeout(idle)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(idle)
      if (code === 0) resolve()
      else
        reject(
          new Error(
            `A compilação do Super Mario 3D Land Recompiled falhou (código ${code ?? 'desconhecido'}).${lines.length ? `\n${lines.join('\n')}` : ''}`
          )
        )
    })
  })
}

async function extractEmbeddedSources(
  launcherExe: string,
  sourceDir: string
): Promise<void> {
  const buildScript = join(sourceDir, 'scripts', 'build_game.ps1')
  const markerFile = join(sourceDir, '.ghost-extracted-from')
  const stamp = `${launcherExe}`
  const existingStamp = await readFile(markerFile, 'utf8').catch(() => '')
  if (existingStamp === stamp && existsSync(buildScript)) return

  await rm(sourceDir, { recursive: true, force: true }).catch(() => undefined)
  await mkdir(sourceDir, { recursive: true })
  const zipPath = join(sourceDir, '.GameSources.zip')
  const psBody = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$launcher = ${JSON.stringify(launcherExe)}
$zip = ${JSON.stringify(zipPath)}
$dest = ${JSON.stringify(sourceDir)}
$asm = [System.Reflection.Assembly]::LoadFile($launcher)
$stream = $asm.GetManifestResourceStream('GameSources.zip')
if (-not $stream) { throw 'Recurso GameSources.zip não encontrado em SM3DL-Launcher.exe.' }
$out = [System.IO.File]::Create($zip)
try { $stream.CopyTo($out) } finally { $out.Dispose(); $stream.Dispose() }
[System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $dest)
Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
`
  const encoded = Buffer.from(psBody, 'utf16le').toString('base64')
  await runPowerShell(
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      encoded
    ],
    sourceDir
  )

  if (!existsSync(buildScript))
    throw new Error(
      'Não encontrei scripts/build_game.ps1 após extrair os arquivos de compilação do SM3DL-Launcher.exe.'
    )
  await writeFile(markerFile, stamp, 'utf8')
}

/**
 * Compila o Super Mario 3D Land Recompiled em modo headless usando `GameSources.zip`
 * embutido em `SM3DL-Launcher.exe` e `scripts/build_game.ps1 -Portable`.
 */
export async function runSm3dlPrepare(
  installDir: string,
  romPath: string | undefined,
  onProgress: (fraction: number, message: string) => void
): Promise<string> {
  if (!romPath || !existsSync(romPath))
    throw new Error(
      'Associe a ROM europeia de Super Mario 3D Land (.3ds, .cci ou .cxi) antes de preparar.'
    )

  const ext = extname(romPath).slice(1).toLowerCase()
  if (!['3ds', 'cci', 'cxi'].includes(ext))
    throw new Error(
      `O Super Mario 3D Land Recompiled exige uma ROM descriptografada em .3ds, .cci ou .cxi (arquivo selecionado: .${ext || 'desconhecido'}).`
    )

  const header = await read3dsHeader(romPath)
  if (header?.region && header.region !== 'eur') {
    const found =
      header.region === 'usa'
        ? `Americana (${header.productCode || 'USA'})`
        : `Japonesa (${header.productCode || 'JPN'})`
    throw new Error(
      `O Super Mario 3D Land Recompiled exige a ROM Europeia (CTR-P-AREP), mas o arquivo selecionado é ${found}. Selecione a cópia Europeia (ou instale o 3DNewLand para a versão USA).`
    )
  }

  const launcherExe = join(installDir, 'SM3DL-Launcher.exe')
  if (!existsSync(launcherExe))
    throw new Error(
      'Não encontrei o SM3DL-Launcher.exe na pasta de instalação.'
    )

  const sourceDir = join(installDir, 'LauncherData', 'ghost-source')
  const gameDir = sm3dlGameDir(installDir)
  await mkdir(gameDir, { recursive: true })
  await mkdir(sm3dlSaveDir(installDir), { recursive: true })

  onProgress(0.06, 'Extraindo código de compilação do SM3DL-Launcher.exe…')
  await extractEmbeddedSources(launcherExe, sourceDir)

  const buildScript = join(sourceDir, 'scripts', 'build_game.ps1')
  onProgress(0.12, 'Iniciando compilação portátil do Super Mario 3D Land…')
  await runPowerShell(
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      buildScript,
      '-Portable',
      '-Cartridge',
      romPath,
      '-Language',
      'pt',
      '-OutputDirectory',
      gameDir
    ],
    sourceDir,
    (line) => {
      const stage = stageProgress(line)
      if (stage) onProgress(stage.fraction, stage.message)
    }
  )

  if (!isSm3dlBuilt(installDir))
    throw new Error(
      'A compilação terminou, mas faltam arquivos obrigatórios do jogo em LauncherData\\Game.'
    )

  // Atualiza LauncherData\launcher.ini com a ROM usada para manter compatibilidade com o SM3DL-Launcher.exe.
  const iniPath = join(installDir, 'LauncherData', 'launcher.ini')
  const existingIni = await readFile(iniPath, 'utf8').catch(() => '')
  const lines = existingIni
    .split(/\r?\n/)
    .filter((l) => l.trim() && !/^rom=/i.test(l.trim()))
  lines.push(`rom=${romPath}`)
  await writeFile(iniPath, `${lines.join('\n')}\n`, 'utf8')

  onProgress(1, 'Pronto para jogar.')
  return sm3dlGameExe(installDir)
}
