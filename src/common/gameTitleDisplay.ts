/** Limite máximo de caracteres para edição manual do nome do jogo (até 2 linhas). */
export const MAX_GAME_TITLE_LENGTH = 64
export const MAX_GAME_TITLE_LINES = 2

/** Normaliza texto digitado/colado na edição de nome (sem quebras de linha e respeitando o limite). */
export function sanitizeEditableGameTitle(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').slice(0, MAX_GAME_TITLE_LENGTH)
}

/** Mesma limpeza de getCanonicalGameTitle (externalGameGroups), sem dependência circular. */
function canonical(title: string): string {
  return title
    .replace(/[[(].*?[\])]/g, ' ')
    .replace(
      /\b(?:ofme|rune|tenoke|codex|skidrow|flt|reloaded|hoodlum|empress|cpy|elamigos|fitgirl|dodi|goldberg|clean steam files|own csf)\b/gi,
      ' '
    )
    .replace(/\b(?:build\s*)?\d{5,}\b/gi, ' ')
    .replace(/\b(?:v|ver|version)?\s*\d+(?:\.\d+)+\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Nome limpo do jogo para sugestões e títulos de grupo. Versão, build,
 * plataforma, grupo da release e extras ("+ Co-op", "Online") ficam nos
 * detalhes de cada fonte, nunca no nome.
 */
export function displayGameTitle(raw: string): string {
  if (!raw) return ''
  let title = raw
    .replace(/\s+/g, ' ')
    // "Jogo Switch NSP + Update (eShop)", "Jogo NSP/XCI", "Jogo - Nintendo Switch"
    .replace(/\s*[-–|]?\s*(?:Nintendo\s+)?Switch\b.*$/i, '')
    .replace(/\s+(?:NSP|XCI|NSZ|XCZ)\b.*$/i, '')
    // "PC Game Download", "Free Download", "Download Free", "Pre-Installed", "Repack"
    .replace(/\b(?:PC\s+)?Game\s+Download\b/gi, ' ')
    .replace(
      /\bFree\s+(?:PC\s+)?Download\b|\bDownload\s+(?:Free|Grátis)\b|\bBaixar\s+Grátis\b/gi,
      ' '
    )
    .replace(
      /\b(?:Pre-?installed|Repack|Portable|Torrent|Direct\s+Link)\b/gi,
      ' '
    )
  title = canonical(title)
    // "+ Co-op", "+ All DLC + Online", "+ Update" que sobram fora de parênteses
    .replace(/\s*\+\s*.*$/, '')
    .replace(/\s*[-–|:]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
  return title
}

/** Texto que não é nome de jogo: descrição de imagem, DLC, trilha, ferramenta. */
const NON_GAME_SUGGESTION =
  /\b(?:cover\s*art|featuring|wallpaper|screenshot|artwork|key\s*art|logo|thumbnail|image\s+of|soundtrack|OST|artbook|art\s*book|season\s+pass|expansion\s+pass|deluxe\s+upgrade|upgrade(?:\s+pack)?|dlc|costume|skin\s+pack|supporter\s+pack|cosmetic|demo|playtest|dedicated\s+server|sdk|mod\s+tools)\b/i

export function isGameSuggestion(title: string): boolean {
  const clean = title.trim()
  return (
    clean.length >= 2 &&
    clean.length <= 60 &&
    clean.split(/\s+/).length <= 10 &&
    !NON_GAME_SUGGESTION.test(clean)
  )
}

/** Limpa, filtra e remove duplicatas (sem diferenciar maiúsculas/pontuação). */
export function cleanGameSuggestions(
  raw: Iterable<string>,
  limit = 8
): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string' || NON_GAME_SUGGESTION.test(item)) continue
    const title = displayGameTitle(item)
    if (!isGameSuggestion(title)) continue
    const key = title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
    if (!key || seen.has(key)) continue
    seen.add(key)
    result.push(title)
    if (result.length >= limit) break
  }
  return result
}
