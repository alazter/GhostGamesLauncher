import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'graceful-fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  findStandardInstaller,
  installerKindOf,
  msiProgramFolder,
  silentUninstaller,
  unattendedCommand
} from '../installerRun'

const pe = (...marks: string[]) =>
  Buffer.concat([
    Buffer.from('MZ'),
    Buffer.alloc(4096),
    ...marks.map((mark) => Buffer.from(mark))
  ])

describe('instalador padrão de recomp (Inno/NSIS/MSI)', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ghost-installer-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  test('reconhece pela assinatura, não pelo nome', () => {
    // mc3port-0.4.3-windows-setup.exe e MotorStormPR-…-setup.exe são Inno Setup.
    expect(
      installerKindOf('mc3port-0.4.3-windows-setup.exe', pe('Inno Setup Setup Data (6.4.0)'))
    ).toBe('inno')
    // Instaladores do Tauri/electron-builder são NSIS.
    expect(
      installerKindOf('dwe-launcher_0.1.26_x64-setup.exe', pe('NullsoftInst'))
    ).toBe('nsis')
    expect(installerKindOf('Game_1.0_x64_en-US.msi', Buffer.alloc(0))).toBe('msi')
    // Kit de compilação (HWDER Setup.exe, builder PyInstaller) não é instalador padrão.
    expect(installerKindOf('HWDER Setup.exe', pe('_pyinstaller_pyz'))).toBe(undefined)
    // Exe portátil com nome de versão (WakfuRecomp-0.1.6-windows-x64.exe) continua sendo o jogo.
    expect(installerKindOf('WakfuRecomp-0.1.6-windows-x64.exe', pe('RecompLauncher'))).toBe(undefined)
    expect(installerKindOf('unins000.exe', pe('Inno Setup Setup Data'))).toBe(undefined)
    expect(installerKindOf('vc_redist.x64.exe', pe('NullsoftInst'))).toBe(undefined)
    expect(installerKindOf('notes.txt', pe('Inno Setup Setup Data'))).toBe(undefined)
  })

  test('acha o instalador mais raso na pasta extraída', async () => {
    mkdirSync(join(root, 'extra'))
    writeFileSync(join(root, 'extra', 'Other-Setup.exe'), pe('NullsoftInst'))
    writeFileSync(join(root, 'Game-Setup.exe'), pe('Inno Setup Setup Data'))
    writeFileSync(join(root, 'readme.txt'), 'x')
    expect(await findStandardInstaller(root)).toEqual({
      file: join(root, 'Game-Setup.exe'),
      kind: 'inno'
    })
  })

  test('sem instalador padrão não devolve nada', async () => {
    writeFileSync(join(root, 'HWDER Setup.exe'), pe('_pyinstaller_pyz'))
    expect(await findStandardInstaller(root)).toBe(undefined)
  })

  test('monta o modo silencioso de cada tipo com a pasta de destino', () => {
    const target = 'N:\\Alazter Games\\Recomps\\Midnight Club 3'
    expect(unattendedCommand('inno', 'C:\\x\\setup.exe', target).commandLine).toBe(
      `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /NOICONS /DIR="${target}"`
    )
    // NSIS: /D= por último e sem aspas, mesmo com espaços.
    expect(unattendedCommand('nsis', 'C:\\x\\setup.exe', target).commandLine).toBe(
      `/S /D=${target}`
    )
    const msi = unattendedCommand('msi', 'C:\\x\\Game.msi', target)
    expect(msi.program).toBe('msiexec.exe')
    expect(msi.commandLine).toBe(`/a "C:\\x\\Game.msi" /qn TARGETDIR="${target}"`)
  })

  test('acha o desinstalador silencioso deixado pelo instalador', async () => {
    expect(await silentUninstaller(root)).toBe(undefined)
    writeFileSync(join(root, 'unins000.exe'), 'MZ')
    expect((await silentUninstaller(root))?.commandLine).toBe(
      '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART'
    )
  })

  test('traz para cima a pasta do msi que tem o programa do manifesto', async () => {
    const deep = join(root, 'PFiles', 'Type X Recomp')
    mkdirSync(join(deep, 'bin'), { recursive: true })
    writeFileSync(join(deep, 'bin', 'typex.exe'), 'MZ')
    expect(await msiProgramFolder(root, ['bin/typex.exe'])).toBe(deep)
    expect(await msiProgramFolder(root, [])).toBe(join(deep, 'bin'))
  })
})
