import { spawn } from 'child_process'
import { open, readdir } from 'fs/promises'
import { basename, dirname, extname, join } from 'path'

/**
 * Recomps de "configuração fácil" cujo arquivo Windows é um instalador padrão (Inno Setup, NSIS ou MSI) em vez
 * de um zip portátil: o `recomplauncher.json` manda abrir um programa (mc3.exe, MotorStormLauncher.exe...) que
 * só existe depois que o instalador roda. O RecompLauncher recusa esses ("This release is an installer") e o
 * Ghost transformava o setup no programa do card, sem achar o jogo nem preparar a ROM. Aqui o Ghost reconhece
 * o instalador pela assinatura (não pelo nome) e o roda em modo silencioso dentro da pasta do recomp, para o
 * fluxo normal (programa do manifesto, ROM, preparo) continuar sozinho.
 *
 * Kits de compilação (HWDER Setup.exe, builders em PyInstaller) não têm essas assinaturas e continuam no
 * caminho do setupKit.ts.
 */
export type InstallerKind = 'inno' | 'nsis' | 'msi'

/** Assinaturas no começo do arquivo: o carregador do Inno (~1 MB) e o cabeçalho do NSIS logo após o PE. */
const MARKS: Array<[InstallerKind, Buffer[]]> = [
  ['inno', [Buffer.from('Inno Setup Setup Data'), Buffer.from('JR.Inno.Setup')]],
  ['nsis', [Buffer.from('NullsoftInst'), Buffer.from('Nullsoft.NSIS')]]
]
const SCAN_BYTES = 8 * 1024 * 1024

/** Desinstaladores e instaladores de runtimes nunca são o instalador do recomp. */
const NOT_OURS = /unins|uninstall|redist|vc_?redist|dxsetup|directx|dotnet|netfx|webview2|vulkan|driver/i

/** Tipo de instalador pelos bytes do arquivo (puro, para teste). */
export function installerKindOf(
  name: string,
  head: Buffer
): InstallerKind | undefined {
  if (NOT_OURS.test(basename(name))) return undefined
  if (/\.msi$/i.test(name)) return 'msi'
  if (!/\.exe$/i.test(name)) return undefined
  if (head.length < 2 || head[0] !== 0x4d || head[1] !== 0x5a) return undefined
  for (const [kind, marks] of MARKS)
    if (marks.some((mark) => head.includes(mark))) return kind
  return undefined
}

export async function installerKind(
  file: string
): Promise<InstallerKind | undefined> {
  if (/\.msi$/i.test(file)) return installerKindOf(file, Buffer.alloc(0))
  if (extname(file).toLowerCase() !== '.exe') return undefined
  const handle = await open(file, 'r').catch(() => undefined)
  if (!handle) return undefined
  try {
    const buffer = Buffer.alloc(SCAN_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, SCAN_BYTES, 0)
    return installerKindOf(file, buffer.subarray(0, bytesRead))
  } finally {
    await handle.close()
  }
}

/** Instalador padrão na pasta ou uma pasta abaixo (o mais raso primeiro). */
export async function findStandardInstaller(
  directory: string
): Promise<{ file: string; kind: InstallerKind } | undefined> {
  const levels: string[][] = [[directory], []]
  for (let depth = 0; depth < levels.length; depth++) {
    const files: string[] = []
    for (const folder of levels[depth]) {
      for (const item of await readdir(folder, { withFileTypes: true }).catch(
        () => []
      )) {
        const path = join(folder, item.name)
        if (item.isDirectory()) {
          if (depth === 0 && !item.name.startsWith('.') && item.name !== 'recompdata')
            levels[1].push(path)
        } else if (item.isFile() && /\.(exe|msi)$/i.test(item.name))
          files.push(path)
      }
    }
    for (const file of files.sort()) {
      const kind = await installerKind(file)
      if (kind) return { file, kind }
    }
  }
  return undefined
}

/**
 * Linha de comando do modo silencioso, já montada (windowsVerbatimArguments): o NSIS exige `/D=` por último e
 * sem aspas, mesmo com espaços no caminho; o Inno e o msiexec aceitam o caminho entre aspas.
 */
export function unattendedCommand(
  kind: InstallerKind,
  file: string,
  target: string
): { program: string; commandLine: string } {
  switch (kind) {
    case 'inno':
      return {
        program: file,
        commandLine: `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /NOICONS /DIR="${target}"`
      }
    case 'nsis':
      return { program: file, commandLine: `/S /D=${target}` }
    case 'msi':
      return {
        program: 'msiexec.exe',
        commandLine: `/a "${file}" /qn TARGETDIR="${target}"`
      }
  }
}

/** Códigos de saída de sucesso (3010 = msi pede reinício, mas os arquivos já estão no lugar). */
const OK_EXIT = new Set([0, 3010])
const INSTALL_TIMEOUT_MS = 30 * 60 * 1000

function run(
  program: string,
  commandLine: string,
  cwd: string,
  signal?: AbortSignal
): Promise<number> {
  return new Promise((done, fail) => {
    const child = spawn(program, [commandLine], {
      cwd,
      windowsHide: true,
      windowsVerbatimArguments: true,
      stdio: 'ignore'
    })
    const timer = setTimeout(() => {
      child.kill()
      fail(new Error('O instalador do recomp ficou 30 minutos sem terminar.'))
    }, INSTALL_TIMEOUT_MS)
    const abort = () => child.kill()
    signal?.addEventListener('abort', abort, { once: true })
    child.on('error', (error) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      fail(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      done(code ?? -1)
    })
  })
}

/** Instalador que pede administrador (o spawn falha com ERROR_ELEVATION_REQUIRED): roda pelo UAC e espera. */
function runElevated(
  program: string,
  commandLine: string,
  cwd: string,
  signal?: AbortSignal
): Promise<number> {
  const quote = (value: string) => `'${value.replace(/'/g, "''")}'`
  const script = `$p = Start-Process -FilePath ${quote(program)} -ArgumentList ${quote(commandLine)} -Verb RunAs -Wait -PassThru; exit $p.ExitCode`
  // -EncodedCommand (UTF-16LE em base64): nenhuma aspa do caminho precisa ser escapada de novo.
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return run(
    'powershell.exe',
    `-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}`,
    cwd,
    signal
  )
}

/** Roda o instalador em modo silencioso com destino `target`. */
export async function runUnattended(
  kind: InstallerKind,
  file: string,
  target: string,
  signal?: AbortSignal
): Promise<void> {
  if (process.platform !== 'win32')
    throw new Error('Instaladores do Windows só rodam no Windows.')
  const { program, commandLine } = unattendedCommand(kind, file, target)
  let code: number
  try {
    code = await run(program, commandLine, dirname(file), signal)
  } catch (error) {
    if (signal?.aborted) throw error
    code = await runElevated(program, commandLine, dirname(file), signal)
  }
  signal?.throwIfAborted()
  if (!OK_EXIT.has(code))
    throw new Error(
      `O instalador do recomp (${basename(file)}) terminou com o código ${code}.`
    )
}

/** Desinstalador deixado por um instalador padrão na pasta do recomp, com o modo silencioso dele. */
export async function silentUninstaller(
  directory: string
): Promise<{ program: string; commandLine: string } | undefined> {
  const names = (await readdir(directory).catch(() => [] as string[])).sort()
  const inno = names.find((name) => /^unins\d+\.exe$/i.test(name))
  if (inno)
    return {
      program: join(directory, inno),
      commandLine: '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART'
    }
  const nsis = names.find((name) => /^uninstall.*\.exe$/i.test(name))
  if (nsis)
    return {
      program: join(directory, nsis),
      commandLine: `/S _?=${directory}`
    }
  return undefined
}

/** Melhor esforço: tira o registro do Windows (Programas e Recursos) antes de o Ghost apagar a pasta. */
export async function runSilentUninstaller(directory: string): Promise<void> {
  if (process.platform !== 'win32') return
  const uninstaller = await silentUninstaller(directory)
  if (!uninstaller) return
  await run(uninstaller.program, uninstaller.commandLine, directory).catch(
    () => undefined
  )
}

/**
 * O msiexec /a extrai com a árvore de pastas do pacote (ex.: PFiles\Jogo\jogo.exe). Devolve a pasta, dentro
 * de `extracted`, que tem o programa do manifesto (ou o primeiro .exe útil), para o Ghost trazê-la para cima.
 */
export async function msiProgramFolder(
  extracted: string,
  programs: string[]
): Promise<string | undefined> {
  // Nome do programa -> quantas pastas ele fica abaixo da raiz do recomp (bin/jogo.exe = 1).
  const wanted = new Map(
    programs
      .filter((program) => /\.exe$/i.test(program))
      .map((program) => [
        basename(program).toLowerCase(),
        program.split(/[\\/]/).length - 1
      ])
  )
  let fallback: string | undefined
  const walk = async (folder: string, depth: number): Promise<string | undefined> => {
    if (depth > 6) return undefined
    const items = await readdir(folder, { withFileTypes: true }).catch(() => [])
    for (const item of items)
      if (item.isFile() && /\.exe$/i.test(item.name)) {
        const up = wanted.get(item.name.toLowerCase())
        if (up !== undefined) {
          let root = folder
          for (let i = 0; i < up && root !== extracted; i++) root = dirname(root)
          return root
        }
        if (!fallback && !NOT_OURS.test(item.name) && !/setup|install/i.test(item.name))
          fallback = folder
      }
    for (const item of items)
      if (item.isDirectory()) {
        const found = await walk(join(folder, item.name), depth + 1)
        if (found) return found
      }
    return undefined
  }
  return (await walk(extracted, 0)) || fallback
}
