import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'graceful-fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { hiddenConsolePrepare, peSubsystem } from '../hiddenConsole'

/** Cabeçalho PE mínimo com o subsistema pedido (2 = janela, 3 = console). */
function fakePe(subsystem: number) {
  const data = Buffer.alloc(0x200)
  data.writeUInt16LE(0x5a4d, 0) // MZ
  data.writeUInt32LE(0x80, 0x3c) // e_lfanew
  data.writeUInt32LE(0x00004550, 0x80) // PE\0\0
  data.writeUInt16LE(subsystem, 0x80 + 0x5c)
  return data
}

describe('preparação sem janela de console (setup de janela + pythonw)', () => {
  let root: string
  const args = ['--prepare', '--source=C:\\jogo.nup', '--dest', 'C:\\x/game']

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ghost-hidden-console-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function makePackage(subsystem = 2, withCli = true) {
    const exe = join(root, 'DKB-Setup.exe')
    writeFileSync(exe, fakePe(subsystem))
    mkdirSync(join(root, 'python'))
    writeFileSync(join(root, 'python', 'python.exe'), fakePe(3))
    mkdirSync(join(root, 'installer'))
    writeFileSync(join(root, 'installer', '__main__.py'), '')
    if (withCli) writeFileSync(join(root, 'installer', 'cli.py'), '')
    return exe
  }

  it('lê o subsistema do cabeçalho PE', () => {
    const exe = makePackage(2)
    expect(peSubsystem(exe)).toBe(2)
    expect(peSubsystem(join(root, 'python', 'python.exe'))).toBe(3)
    expect(peSubsystem(join(root, 'installer', 'cli.py'))).toBeUndefined()
  })

  it('roda o CLI pelo python.exe do pacote quando o setup é um .exe de janela', () => {
    const exe = makePackage(2)
    expect(hiddenConsolePrepare(exe, args, 'win32')).toEqual({
      program: join(root, 'python', 'python.exe'),
      args: ['-m', 'installer', ...args]
    })
  })

  it('mantém o comando sem o caminho de linha de comando no pacote', () => {
    const exe = makePackage(2, false)
    expect(hiddenConsolePrepare(exe, args, 'win32')).toEqual({
      program: exe,
      args
    })
  })

  it('mantém o .exe quando ele tem entrada própria para o --prepare (MTF: exe_entry.py → prepare_main)', () => {
    const exe = makePackage(2)
    writeFileSync(
      join(root, 'installer', 'exe_entry.py'),
      "if sys.argv[1] == '--prepare': prepare_main(sys.argv[2:])"
    )
    const mtfArgs = ['--prepare', '--game=C:\\jogo.nup']
    expect(hiddenConsolePrepare(exe, mtfArgs, 'win32')).toEqual({
      program: exe,
      args: mtfArgs
    })
  })

  it('mantém o comando quando o setup já é de console, sem --prepare ou fora do Windows', () => {
    const consoleExe = makePackage(3)
    expect(hiddenConsolePrepare(consoleExe, args, 'win32').program).toBe(
      consoleExe
    )
    rmSync(root, { recursive: true, force: true })
    mkdirSync(root)
    const exe = makePackage(2)
    expect(hiddenConsolePrepare(exe, ['--play'], 'win32').program).toBe(exe)
    expect(hiddenConsolePrepare(exe, args, 'linux').program).toBe(exe)
  })
})
