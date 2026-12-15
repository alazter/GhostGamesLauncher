import { closeSync, existsSync, openSync, readSync } from 'graceful-fs'
import { dirname, join } from 'path'

/**
 * Alguns recomps (DKB-Setup, SPR-Setup, TotK-Setup) trazem um .exe de janela que só abre o
 * pythonw.exe do próprio pacote. O pythonw não tem console, então cada python.exe que ele inicia
 * na preparação (gen.py, build_game.py…) sem CREATE_NO_WINDOW ganha um console novo e visível,
 * que o windowsHide do Ghost não alcança. Quando o pacote traz o caminho de linha de comando
 * (python/python.exe + installer/__main__.py + installer/cli.py), a preparação roda direto por
 * `python.exe -m installer`, que é o mesmo cli.main que o .exe chamaria: com windowsHide, o
 * python.exe ganha um console escondido e todos os filhos o herdam, sem janela nenhuma.
 */

const IMAGE_SUBSYSTEM_WINDOWS_GUI = 2

/** Subsistema do cabeçalho PE (2 = janela, 3 = console), ou undefined se não for um PE legível. */
export function peSubsystem(file: string): number | undefined {
  let fd: number | undefined
  try {
    fd = openSync(file, 'r')
    const head = Buffer.alloc(0x40)
    if (
      readSync(fd, head, 0, 0x40, 0) < 0x40 ||
      head.readUInt16LE(0) !== 0x5a4d
    )
      return undefined
    const pe = head.readUInt32LE(0x3c)
    const header = Buffer.alloc(0x5e)
    if (readSync(fd, header, 0, 0x5e, pe) < 0x5e) return undefined
    if (header.readUInt32LE(0) !== 0x00004550) return undefined
    return header.readUInt16LE(0x5c)
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

export interface PrepareCommand {
  program: string
  args: string[]
}

/**
 * Troca o .exe de janela pelo python.exe do pacote quando isso esconde os consoles da preparação.
 * Sem o caminho de linha de comando no pacote, devolve o comando como veio.
 */
export function hiddenConsolePrepare(
  program: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
  subsystem: (file: string) => number | undefined = peSubsystem
): PrepareCommand {
  if (platform !== 'win32' || !/\.exe$/i.test(program)) return { program, args }
  if (!args.includes('--prepare')) return { program, args }
  const root = dirname(program)
  const python = join(root, 'python', 'python.exe')
  const needed = [
    python,
    join(root, 'installer', '__main__.py'),
    join(root, 'installer', 'cli.py')
  ]
  if (!needed.every((path) => existsSync(path))) return { program, args }
  // Pacote com entrada própria do .exe (installer/exe_entry.py, ex.: MTF): o .exe manda o --prepare para outra
  // função (prepare_main, que completa o --dest sozinha) e não para o cli.main do `-m installer`. Aí o atalho
  // não roda a mesma coisa que o .exe e quebra ("--dest required"): fica o .exe como veio.
  if (existsSync(join(root, 'installer', 'exe_entry.py')))
    return { program, args }
  if (subsystem(program) !== IMAGE_SUBSYSTEM_WINDOWS_GUI)
    return { program, args }
  return { program: python, args: ['-m', 'installer', ...args] }
}
