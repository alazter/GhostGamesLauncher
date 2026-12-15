import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'graceful-fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  findProdKeys,
  findSwitchFirmware,
  firmwareNcaCount,
  userProdKeys
} from '../switchGame'

describe('chaves e firmware do Switch escolhidos nas Pastas do Recomp', () => {
  let root: string
  let appData: string | undefined

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ghost-switch-files-'))
    appData = process.env.APPDATA
    // Emuladores "instalados" numa pasta de teste: a detecção automática acha estes.
    process.env.APPDATA = join(root, 'Roaming')
    mkdirSync(join(root, 'Roaming', 'citron', 'keys'), { recursive: true })
    writeFileSync(
      join(root, 'Roaming', 'citron', 'keys', 'prod.keys'),
      'header_key = 00\nmaster_key_00 = 11\n'
    )
    const registered = join(
      root,
      'Roaming',
      'citron',
      'nand',
      'system',
      'Contents',
      'registered'
    )
    mkdirSync(registered, { recursive: true })
    for (let i = 0; i < 60; i++) writeFileSync(join(registered, `${i}.nca`), '')
  })

  afterEach(() => {
    process.env.APPDATA = appData
    rmSync(root, { recursive: true, force: true })
  })

  it('o prod.keys escolhido vale antes do achado nos emuladores', async () => {
    const mine = join(root, 'meu', 'prod.keys')
    mkdirSync(join(root, 'meu'))
    writeFileSync(mine, 'header_key = aa\n')
    expect(await findProdKeys(undefined, mine)).toBe(mine)
    // Pasta com o prod.keys dentro também serve.
    expect(await findProdKeys(undefined, join(root, 'meu'))).toBe(mine)
    // Sem escolha: o do emulador.
    expect(await findProdKeys()).toBe(
      join(root, 'Roaming', 'citron', 'keys', 'prod.keys')
    )
  })

  it('escolha inválida não vale e a detecção automática continua', async () => {
    const bad = join(root, 'ruim.keys')
    writeFileSync(bad, 'nada aqui')
    expect(await userProdKeys(bad)).toBeUndefined()
    expect(await findProdKeys(undefined, bad)).toBe(
      join(root, 'Roaming', 'citron', 'keys', 'prod.keys')
    )
  })

  it('a pasta de firmware escolhida vale antes da do emulador', async () => {
    const mine = join(root, 'firmware')
    mkdirSync(mine)
    writeFileSync(join(mine, 'a.nca'), '')
    expect(await firmwareNcaCount(mine)).toBe(1)
    expect(await findSwitchFirmware(undefined, false, mine)).toBe(mine)
    expect(await findSwitchFirmware()).toContain('citron')
    // Pasta sem .nca: ignorada.
    const empty = join(root, 'vazia')
    mkdirSync(empty)
    expect(await findSwitchFirmware(undefined, false, empty)).toContain(
      'citron'
    )
  })
})
