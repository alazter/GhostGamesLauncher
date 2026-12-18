import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'graceful-fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { isSetupProgram, pickSetupProgram, setupKitGame } from '../setupKit'

describe('kit de instalação de recomp (ex.: HWDER Setup.exe)', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ghost-setupkit-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  test('reconhece setups e ignora desinstaladores e redistribuíveis', () => {
    expect(isSetupProgram('C:\\HWDER\\HWDER Setup.exe')).toBe(true)
    expect(isSetupProgram('TotK-Setup.exe')).toBe(true)
    expect(isSetupProgram('unins000.exe')).toBe(false)
    expect(isSetupProgram('vc_redist.x64.exe')).toBe(false)
    expect(isSetupProgram('hwder.exe')).toBe(false)
    expect(isSetupProgram('setup.py')).toBe(false)
  })

  test('escolhe o setup mais raso quando não há executável do jogo', () => {
    const dir = join(root, 'HWDER')
    expect(
      pickSetupProgram(dir, [
        join(dir, 'source', 'tools', 'Other Setup.exe'),
        join(dir, 'HWDER Setup.exe'),
        join(dir, 'unins000.exe')
      ])
    ).toBe(join(dir, 'HWDER Setup.exe'))
    expect(pickSetupProgram(dir, [join(dir, 'unins000.exe')])).toBeUndefined()
  })

  test('acha o hwder.exe compilado só quando a versão do kit confere', () => {
    const install = join(root, 'HWDER')
    const local = join(root, 'Local')
    const data = join(local, 'HWDER')
    mkdirSync(join(install, 'source'), { recursive: true })
    mkdirSync(join(data, 'play'), { recursive: true })
    writeFileSync(
      join(install, 'source', 'version.txt'),
      'v0.3.6\ned35070d27\n'
    )
    expect(setupKitGame('hwder', install, local)).toBeUndefined()
    writeFileSync(join(data, 'play', 'hwder.exe'), '')
    writeFileSync(
      join(data, 'setup-inputs.json'),
      JSON.stringify({ built_version: 'v0.3.5' })
    )
    expect(setupKitGame('hwder', install, local)).toBeUndefined()
    writeFileSync(
      join(data, 'setup-inputs.json'),
      JSON.stringify({ built_version: 'v0.3.6' })
    )
    expect(setupKitGame('hwder', install, local)).toBe(
      join(data, 'play', 'hwder.exe')
    )
    expect(setupKitGame('outro', install, local)).toBeUndefined()
  })

  test('usa a pasta de dados escolhida no setup (setup-prefs.json)', () => {
    const install = join(root, 'HWDER')
    const local = join(root, 'Local')
    const chosen = join(root, 'Jogos', 'HWDER-data')
    mkdirSync(join(install, 'source'), { recursive: true })
    mkdirSync(join(local, 'HWDER'), { recursive: true })
    mkdirSync(join(chosen, 'play'), { recursive: true })
    writeFileSync(join(install, 'source', 'version.txt'), 'v0.3.6\n')
    writeFileSync(
      join(local, 'HWDER', 'setup-prefs.json'),
      JSON.stringify({ schema: 1, data: chosen })
    )
    writeFileSync(join(chosen, 'play', 'hwder.exe'), '')
    writeFileSync(
      join(chosen, 'setup-inputs.json'),
      JSON.stringify({ built_version: 'v0.3.6' })
    )
    expect(setupKitGame('hwder', install, local)).toBe(
      join(chosen, 'play', 'hwder.exe')
    )
  })
})
