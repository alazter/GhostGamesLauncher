import { catalogIsSpecific, factsFromReadme, readmeUrls } from '../romReadme'
import type { RecompEntry } from 'common/types/recomp'

jest.mock('backend/logger', () => ({
  logInfo: () => undefined,
  logWarning: () => undefined,
  LogPrefix: {}
}))

describe('README do projeto: ROM compatível quando o catálogo é vago', () => {
  it('SpaghettiKart: região USA, SHA-1 e .z64', () => {
    const facts = factsFromReadme(
      `### 1. Verify your ROM dump
The US ROM is the only supported version. You can verify you have dumped a supported copy of the game by using the SHA-1 File Checksum Online. The hash for a US ROM is SHA-1: 579C48E211AE952530FFC8738709F078D5DD215E
### 2. Verify your ROM is in .z64 format
Your ROM needs to be in .z64 format.
* Radeon HD 7750 and newer`,
      { version: '0.9.1', tag: 'v0.9.1' }
    )
    expect(facts).toContain('Região: USA')
    expect(facts).toContain('SHA-1: 579C48E211AE952530FFC8738709F078D5DD215E')
    expect(facts).toContain('Formato citado pelo projeto: .z64')
  })

  it('Banjo: "North American 1.0 version" vira USA e versão 1.0; a versão do recomp não entra', () => {
    const facts = factsFromReadme(
      'Simply provide your copy of the North American 1.0 version of the game in the main menu. Download v1.0.2 from Releases.',
      { version: '1.0.2', tag: 'v1.0.2' }
    )
    expect(facts).toEqual(['Região: USA', 'Versão do jogo: 1.0'])
  })

  it('CTR Nitro-Fueled: serial e versão do jogo no README', () => {
    const facts = factsFromReadme(
      'Crash Team Racing: Nitro-Fueled (PS4, CUSA13795 v1.21) running natively. You need your own dump of the game.',
      { version: '0.5.3', tag: 'v0.5.3' }
    )
    expect(facts).toContain('ID esperado: CUSA13795')
    expect(facts).toContain('Versão do jogo: 1.21')
  })

  it('frases de driver e compilação não contam', () => {
    expect(
      factsFromReadme(
        'Requires a Radeon HD 7750 GPU with Vulkan 1.2. Build from source with CMake 3.20.',
        { version: '1.0.0', tag: 'v1.0.0' }
      )
    ).toEqual([])
  })

  it('catálogo já preciso não precisa do README', () => {
    expect(
      catalogIsSpecific({
        needs:
          'Your own legally dumped Paper Mario: The Origami King v1.0.1 (Build ID E74395F066FD8CCB)'
      } as RecompEntry)
    ).toBe(true)
    expect(
      catalogIsSpecific({
        needs: "Your own copy of The Legend of Zelda: Majora's Mask"
      } as RecompEntry)
    ).toBe(false)
  })

  it('endereço do README no GitHub, GitLab e Forgejo', () => {
    expect(readmeUrls({ repo: 'Zelda64Recomp/Zelda64Recomp' })[0]).toBe(
      'https://raw.githubusercontent.com/Zelda64Recomp/Zelda64Recomp/HEAD/README.md'
    )
    expect(readmeUrls({ repo: 'a/b', host: 'gitlab' })[0]).toBe(
      'https://gitlab.com/a/b/-/raw/HEAD/README.md'
    )
    expect(readmeUrls({ repo: 'codeberg.org/a/b', host: 'forgejo' })[0]).toBe(
      'https://codeberg.org/a/b/raw/branch/main/README.md'
    )
  })
})
