/**
 * Descrições das entradas dos recomps (recomplauncher.json: "label" do jogo, "needs" do catálogo) vêm em inglês,
 * escritas livremente por cada projeto. Com o Ghost em português, monta a mesma frase em português a partir das
 * partes que se repetem (pasta/arquivo, o seu dump de <jogo>, plataforma, jogo base X, atualização Y, formatos,
 * prod.keys, firmware, DLC). Sem reconhecer a frase toda, devolve undefined: quem chama usa um texto genérico em
 * português e mostra o original só na dica (tooltip).
 */

const PLATFORMS: Array<[RegExp, string]> = [
  [/nintendo switch 2|switch 2/i, 'Nintendo Switch 2'],
  [/nintendo switch|switch/i, 'Nintendo Switch'],
  [/nintendo 3ds|3ds/i, 'Nintendo 3DS'],
  [/nintendo ds|\bnds\b|\bds\b/i, 'Nintendo DS'],
  [/nintendo 64|n64/i, 'Nintendo 64'],
  [/gamecube/i, 'GameCube'],
  [/wii u/i, 'Wii U'],
  [/\bwii\b/i, 'Wii'],
  [/virtual boy/i, 'Virtual Boy'],
  [/game boy advance|gba/i, 'Game Boy Advance'],
  [/game boy color|gbc/i, 'Game Boy Color'],
  [/game boy|\bgb\b/i, 'Game Boy'],
  [/super nintendo|snes|super famicom/i, 'Super Nintendo'],
  [/\bnes\b|famicom/i, 'NES'],
  [/playstation 5|ps5/i, 'PlayStation 5'],
  [/playstation 4|ps4/i, 'PlayStation 4'],
  [/playstation 3|ps3/i, 'PlayStation 3'],
  [/playstation 2|ps2/i, 'PlayStation 2'],
  [/playstation vita|ps vita|vita/i, 'PS Vita'],
  [/playstation portable|\bpsp\b/i, 'PSP'],
  [/playstation|ps1|psx/i, 'PlayStation'],
  [/xbox series/i, 'Xbox Series X|S'],
  [/xbox one|xone/i, 'Xbox One'],
  [/xbox 360|x360/i, 'Xbox 360'],
  [/\bxbox\b/i, 'Xbox'],
  [/sega\s*32x|\b32x\b/i, '32X'],
  [/sega saturn|saturn/i, 'Saturn'],
  [/dreamcast/i, 'Dreamcast'],
  [/game gear/i, 'Game Gear'],
  [/master system/i, 'Master System'],
  [/sega genesis|genesis|mega drive/i, 'Genesis'],
  [/turbografx[\s-]*16|pc engine/i, 'TurboGrafx-16'],
  [/atari 2600/i, 'Atari 2600'],
  [/philips cd-?i|\bcd-?i\b/i, 'CD-i'],
  [/amiga/i, 'Amiga'],
  [/arcade/i, 'Arcade'],
  [/mobile|android|ios|j2me|nokia/i, 'Mobile'],
  [/\bpc\b|windows|ms-?dos|\bdos\b/i, 'PC']
]

/** "NSP, XCI, NSZ or XCZ" → "NSP, XCI, NSZ ou XCZ". */
const formats = (text: string) =>
  text.replace(/\s+or\s+/gi, ' ou ').replace(/\s+and\s+/gi, ' e ')

/** Uma parte da lista depois dos dois-pontos ("the base game 1.0.0 (NSP...)", "your console's prod.keys"...). */
function part(text: string): string | undefined {
  const t = text
    .trim()
    .replace(/^(and|plus)\s+/i, '')
    .replace(/\.$/, '')
  if (!t) return ''
  const paren = t.match(/\(([^)]+)\)\s*$/)
  const tail = paren ? ` (${formats(paren[1])})` : ''
  const body = paren ? t.slice(0, paren.index).trim() : t
  let m = body.match(
    /^(?:the\s+)?base game(?:\s+(?:v(?:ersion)?\s*)?([\d.]+\w*))?$/i
  )
  if (m) return `jogo base${m[1] ? ` ${m[1]}` : ''}${tail}`
  m =
    body.match(/^(?:the\s+)?(?:v(?:ersion)?\s*)?([\d.]+\w*)\s+update$/i) ||
    body.match(
      /^(?:the\s+)?update\s+(?:v(?:ersion)?\s*)?([\d.]+\w*)(?:\s*\(v\d+\))?$/i
    )
  if (m) return `atualização ${m[1]}${tail}`
  if (/^(?:the\s+)?(?:latest\s+)?update$/i.test(body))
    return `a atualização${tail}`
  if (/^(?:your\s+)?(?:console's\s+|own\s+)?prod\.keys$/i.test(body))
    return `o prod.keys do seu console${tail}`
  if (/^(?:the\s+|your\s+)?(?:switch\s+)?firmware$/i.test(body))
    return `o firmware do Switch${tail}`
  m = body.match(
    /^(?:the\s+|any\s+|your\s+)?(?:optional\s+)?dlcs?(?:\s+(.+))?$/i
  )
  if (m) return `a DLC${m[1] ? ` ${m[1]}` : ''}${tail}`
  return undefined
}

/** Começo da frase ("A folder with your own dump of X for Nintendo Switch"). */
function head(text: string): string | undefined {
  const m = text
    .trim()
    .match(
      /^(?:(a|an|one)\s+(folder|directory|file|\.?\w+ file|disc image|rom)\s+(?:with|of|containing)\s+)?(?:your\s+(?:own\s+)?)?(?:legally\s+)?(?:dump(?:ed copy)?|copy|backup|rom)\s+of\s+(.+?)(?:\s+for\s+(.+?))?(?:\s*\(([^)]+)\))?$/i
    )
  if (!m) return undefined
  const kind = (m[2] || '').toLowerCase()
  const start = /folder|directory/.test(kind)
    ? 'Uma pasta com o seu dump de'
    : kind
      ? 'Um arquivo com o seu dump de'
      : 'O seu dump de'
  const platform = m[4]
    ? PLATFORMS.find(([pattern]) => pattern.test(m[4]))?.[1] || m[4]
    : ''
  const extra = m[5] ? ` (${formats(m[5])})` : ''
  return `${start} ${m[3].trim()}${platform ? ` do ${platform}` : ''}${extra}`
}

/** Frase em português para a descrição em inglês, ou undefined quando não dá para traduzir com segurança. */
export function translateRecompLabel(text?: string): string | undefined {
  const label = text?.trim()
  if (!label) return undefined
  const simple = label.match(
    /^your\s+(?:own\s+)?(?:copy|dump)\s+of\s+(.+?)\.?$/i
  )
  if (simple) return `A sua própria cópia de ${simple[1]}.`
  const colon = label.indexOf(':')
  const first = head(
    colon >= 0 ? label.slice(0, colon) : label.replace(/\.$/, '')
  )
  if (!first) return undefined
  if (colon < 0) return `${first}.`
  // "a, b and c" → partes; vírgulas dentro de parênteses não separam.
  const rest = label.slice(colon + 1)
  const pieces: string[] = []
  let depth = 0
  let current = ''
  for (let i = 0; i < rest.length; i++) {
    const char = rest[i]
    if (char === '(') depth++
    if (char === ')') depth--
    const andHere =
      depth === 0 && /^\s+and\s+/i.test(rest.slice(i)) && current.trim()
    if (depth === 0 && (char === ',' || andHere)) {
      pieces.push(current)
      current = ''
      if (andHere)
        i += (rest.slice(i).match(/^\s+and\s+/i)?.[0].length || 1) - 1
      continue
    }
    current += char
  }
  pieces.push(current)
  const translated = pieces.map(part).filter((item) => item !== '')
  if (translated.some((item) => item === undefined)) return undefined
  const list = translated as string[]
  const joined =
    list.length > 1
      ? `${list.slice(0, -1).join(', ')} e ${list[list.length - 1]}`
      : list[0] || ''
  return joined ? `${first}: ${joined}.` : `${first}.`
}

/** Texto em português quando a descrição em inglês não é reconhecida. */
export function genericRecompLabel(game?: string): string {
  return game
    ? `A sua própria cópia de ${game}. Veja os detalhes abaixo (o texto original do projeto, em inglês, fica na dica).`
    : 'A sua própria cópia do jogo. Veja os detalhes abaixo (o texto original do projeto, em inglês, fica na dica).'
}

/** Inglês sem marca de português: a descrição livre do projeto que precisa de tradução. */
export const looksEnglishLabel = (text: string) =>
  (
    text.match(
      /\b(the|your|with|and|for|of|or|from|own|game|folder|update)\b/gi
    ) || []
  ).length >= 2 && !/[ãõçáéíóú]|\b(sua|seu|com|pasta|jogo)\b/i.test(text)

/** Descrição do projeto no idioma do Ghost: em português traduz (ou dá o texto genérico); nos outros, como veio. */
export function localizeRecompLabel(
  text: string | undefined,
  language: string,
  game?: string
): string | undefined {
  if (!text || !/^pt/i.test(language) || !looksEnglishLabel(text)) return text
  return translateRecompLabel(text) || genericRecompLabel(game)
}
