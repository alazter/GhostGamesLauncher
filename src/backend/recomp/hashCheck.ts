/**
 * Conferência do arquivo baixado de um recomp. O SHA-256 do catálogo do RecompLauncher é a referência; quando não
 * bate, o Ghost compara com o digest que o próprio GitHub publica no asset. Bater só com o GitHub não instala
 * sozinho: o usuário tem de confirmar ("Instalar mesmo assim"), e a confirmação vale só para aquele arquivo exato.
 */

export type HashVerdict =
  /** Confere com o catálogo. */
  | 'ok'
  /** Não confere com o catálogo, mas é exatamente o arquivo que o usuário já confirmou. */
  | 'approved'
  /** Não confere com o catálogo, mas confere com o publicado no GitHub: precisa da confirmação do usuário. */
  | 'github-only'
  /** Não confere com nada: bloqueado. */
  | 'mismatch'

export interface HashApproval {
  assetName: string
  sha256: string
}

export function hashVerdict(options: {
  actual: string
  catalog?: string
  github?: string
  assetName: string
  approved?: HashApproval
}): HashVerdict {
  const actual = options.actual.toLowerCase()
  const catalog = options.catalog?.toLowerCase()
  const github = options.github?.toLowerCase()
  if (!catalog || actual === catalog) return 'ok'
  if (
    options.approved &&
    options.approved.assetName === options.assetName &&
    options.approved.sha256.toLowerCase() === actual
  )
    return 'approved'
  if (github && actual === github && github !== catalog) return 'github-only'
  return 'mismatch'
}

export const HASH_GITHUB_ONLY =
  'O desenvolvedor trocou o arquivo desta versão depois que o catálogo do RecompLauncher registrou. O arquivo confere com o publicado no GitHub do projeto. Se quiser instalar, clique em "Instalar mesmo assim".'

export const HASH_MISMATCH =
  'O arquivo baixado não confere com o SHA-256 do catálogo nem com o publicado pelo projeto: pode estar corrompido ou ter sido alterado. Nada foi instalado.'

/** SHA-256 de um digest do GitHub ("sha256:<hex>"), ou undefined. */
export function githubSha256(digest?: string | null): string | undefined {
  return /^sha256:([0-9a-f]{64})$/i.exec(digest || '')?.[1]?.toLowerCase()
}
