import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'graceful-fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  contentFactLines,
  contentFactsFromText,
  mergeContentFacts,
  updateTitleIdOf
} from 'common/recompContentFacts'
import { findPs4Modules, wantsPs4Modules } from '../ps4Modules'

describe('atualização, DLCs e addons citados no texto', () => {
  it('versão e Title ID da atualização (Switch: base + 800)', () => {
    const facts = contentFactsFromText(
      'Your folder with the Switch base game NSP, the 1.3.0 update NSP, any DLC NSPs and your prod.keys.',
      '01002B00111A2000'
    )
    expect(facts.updateVersions).toEqual(['1.3.0'])
    expect(facts.updateTitleIds).toEqual(['01002B00111A2800'])
    expect(facts.addons.map((addon) => addon.kind)).toContain('keys')
    expect(updateTitleIdOf('0100A3D008C5C000')).toBe('0100A3D008C5C800')
  })

  it('formatos comuns de versão; ignora a versão do próprio recomp', () => {
    expect(
      contentFactsFromText('Game updated to version 1.9.0 is required.')
        .updateVersions
    ).toEqual(['1.9.0'])
    expect(
      contentFactsFromText('Update 3.0.3 (.nsp) for a base game picked as NSP.')
        .updateVersions
    ).toEqual(['3.0.3'])
    expect(
      contentFactsFromText('Recomp update 0.5.17 changelog', undefined, [
        '0.5.17'
      ]).updateVersions
    ).toEqual([])
  })

  it('DLC pelo nome e pelo Title ID', () => {
    const facts = contentFactsFromText(
      'Pokémon Violet DLC (.nsp or .xci), e.g. The Hidden Treasure of Area Zero.'
    )
    expect(facts.dlcs[0].name).toMatch(/Hidden Treasure of Area Zero/)
    const ids = contentFactsFromText(
      'Optional DLC 01008F6008C5F001 for the game.'
    )
    expect(ids.dlcs[0].titleId).toBe('01008F6008C5F001')
  })

  it('módulos do PS4, firmware e texturas com o lugar', () => {
    const facts = contentFactsFromText(
      'Your system modules folder (copy the sys_modules from your PS4 firmware 11.00 into user/sys_modules). Put the HD texture pack in textures.'
    )
    const modules = facts.addons.find((addon) => addon.kind === 'ps4-modules')
    expect(modules).toMatchObject({ version: '11.00' })
    expect(modules?.location).toBe('user/sys_modules')
    expect(facts.addons.some((addon) => addon.kind === 'textures')).toBe(true)
    expect(contentFactLines(facts).join(' ')).toMatch(
      /Módulos do sistema do PS4/
    )
  })

  it('junta fontes sem repetir', () => {
    const a = contentFactsFromText('the 1.3.0 update')
    const b = contentFactsFromText('Needs the 1.3.0 update and the HD pack.')
    const merged = mergeContentFacts(a, b, undefined)
    expect(merged.updateVersions).toEqual(['1.3.0'])
    expect(merged.addons).toHaveLength(1)
  })
})

describe('módulos do sistema do PS4', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ghost-ps4mods-'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('acha a pasta do shadPS4 do RetroBat pela pasta de ROMs', () => {
    const roms = join(root, 'RetroBat', 'roms')
    const modules = join(
      root,
      'RetroBat',
      'emulators',
      'shadps4',
      'user',
      'sys_modules'
    )
    mkdirSync(roms, { recursive: true })
    mkdirSync(modules, { recursive: true })
    expect(findPs4Modules(undefined, roms)).toBeUndefined()
    writeFileSync(join(modules, 'libSceNgs2.sprx'), 'x')
    expect(findPs4Modules(undefined, roms)).toBe(modules)
    expect(wantsPs4Modules('Your system modules folder')).toBe(true)
    expect(wantsPs4Modules('Your game folder')).toBe(false)
  })

  it('a pasta escolhida vale quando tem módulos', () => {
    const chosen = join(root, 'mods')
    mkdirSync(chosen)
    writeFileSync(join(chosen, 'libc.sprx'), 'x')
    expect(findPs4Modules(chosen)).toBe(chosen)
  })
})
