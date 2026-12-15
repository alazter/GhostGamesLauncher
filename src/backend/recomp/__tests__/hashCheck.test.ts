import { githubSha256, hashVerdict } from '../hashCheck'

const CATALOG =
  '6f1ed91f6378df574b0d4ca7b1680adf18b06e443dd4a9fa24c787849d01c6ac'
const GITHUB =
  'c3c10c75dd7070350c744bbf4ab2fdc08d6926d04e6a926cdf0147afd3040e5f'
const OTHER = 'a'.repeat(64)
const NAME = 'MTF-Recomp-v1.0.2-Windows-x64.zip'

describe('conferência do arquivo baixado (catálogo x GitHub)', () => {
  it('confere com o catálogo: instala', () => {
    expect(
      hashVerdict({
        actual: CATALOG,
        catalog: CATALOG,
        github: GITHUB,
        assetName: NAME
      })
    ).toBe('ok')
  })

  it('só confere com o GitHub: pede confirmação, nunca instala sozinho', () => {
    expect(
      hashVerdict({
        actual: GITHUB,
        catalog: CATALOG,
        github: GITHUB,
        assetName: NAME
      })
    ).toBe('github-only')
  })

  it('não confere com nenhum: bloqueia', () => {
    expect(
      hashVerdict({
        actual: OTHER,
        catalog: CATALOG,
        github: GITHUB,
        assetName: NAME
      })
    ).toBe('mismatch')
    // Sem digest do GitHub também bloqueia.
    expect(
      hashVerdict({ actual: OTHER, catalog: CATALOG, assetName: NAME })
    ).toBe('mismatch')
  })

  it('confirmação do usuário vale só para aquele arquivo exato', () => {
    const approved = { assetName: NAME, sha256: GITHUB }
    expect(
      hashVerdict({
        actual: GITHUB,
        catalog: CATALOG,
        github: GITHUB,
        assetName: NAME,
        approved
      })
    ).toBe('approved')
    // Outro conteúdo, mesmo nome: a confirmação não vale.
    expect(
      hashVerdict({
        actual: OTHER,
        catalog: CATALOG,
        github: GITHUB,
        assetName: NAME,
        approved
      })
    ).toBe('mismatch')
    // Mesmo conteúdo, outro arquivo: também não.
    expect(
      hashVerdict({
        actual: GITHUB,
        catalog: CATALOG,
        assetName: 'outro.zip',
        approved
      })
    ).toBe('mismatch')
  })

  it('lê o digest do GitHub', () => {
    expect(githubSha256(`sha256:${GITHUB.toUpperCase()}`)).toBe(GITHUB)
    expect(githubSha256(null)).toBeUndefined()
    expect(githubSha256('md5:abc')).toBeUndefined()
  })
})
