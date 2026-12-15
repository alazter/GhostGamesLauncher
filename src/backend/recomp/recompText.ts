import i18next from 'i18next'

/**
 * Textos que vêm do próprio recomp (rótulo da preparação no recomplauncher.json, linhas `progress` e erros
 * que o programa imprime) chegam em inglês. Com o Ghost em português, eles passam por aqui antes de ir para o
 * card, a linha do tempo e o aviso de erro: frases conhecidas viram português; o que não é conhecido vira uma
 * frase genérica em português, e o texto original continua no log/relatório.
 */

export type RecompTextLanguage = 'pt' | 'en'

/** Idioma escolhido no Ghost (o i18next do backend acompanha a troca de idioma da interface). */
export function recompLanguage(
  language = i18next.language
): RecompTextLanguage {
  return /^pt/i.test(language || '') ? 'pt' : 'en'
}

type Rule = [RegExp, string | ((match: RegExpExecArray) => string)]

const of = (done: string, total: string, unit: string) =>
  `${done} de ${total} ${unit}`

/** Frases dos recomps (RecompLauncher e afins), da mais específica para a mais geral. */
const RULES: Rule[] = [
  // Etapas (linhas `progress` e rótulos da preparação)
  [/^checking your copy of the game/i, 'Conferindo a sua cópia do jogo'],
  [/^getting the compiler/i, 'Baixando o compilador (só na primeira vez)'],
  [
    /^generating game code(?::\s*(\d+)\s*\/\s*(\d+)\s*chunks?)?/i,
    (m) =>
      m[1]
        ? `Gerando o código do jogo: ${of(m[1], m[2], 'blocos')}`
        : 'Gerando o código do jogo'
  ],
  [
    /^compiling game code(?::\s*(\d+)\s*\/\s*(\d+)\s*files?)?/i,
    (m) =>
      m[1]
        ? `Compilando o código do jogo: ${of(m[1], m[2], 'arquivos')}`
        : 'Compilando o código do jogo'
  ],
  [/^translating the game code to c/i, 'Traduzindo o código do jogo para C'],
  [/^linking/i, 'Juntando o código compilado'],
  [
    /^listing the game'?s shaders/i,
    'Listando os shaders do jogo para pré-compilar'
  ],
  [/^pads and the short opening movie/i, 'Controles e o vídeo de abertura'],
  [
    /^game files, fonts and the game code, from your own copy/i,
    'Arquivos do jogo, fontes e código do jogo, a partir da sua cópia'
  ],
  [
    /^builds? the game and its shaders from your (dump|copy)/i,
    'Compilando o jogo e os shaders a partir da sua cópia'
  ],
  [
    /^building the game for this pc from your copy/i,
    'Compilando o jogo para este PC a partir da sua cópia'
  ],
  [
    /^building the game from your copy/i,
    'Compilando o jogo a partir da sua cópia'
  ],
  [/^building shaders?/i, 'Compilando os shaders'],
  [/^extracting/i, 'Extraindo os arquivos do jogo'],
  [/^verifying|^checking/i, 'Conferindo os arquivos'],
  [/^downloading\b/i, 'Baixando arquivos do recomp'],
  [/^installing\b/i, 'Instalando'],
  [/^recompiling\b/i, 'Recompilando o jogo…'],
  [/^preparing (.+?)\.*$/i, (m) => `Preparando ${m[1]}`],
  [/^ready\.?$/i, 'Pronto'],
  [/^done\.?$/i, 'Concluído'],
  // Erros
  [
    /another setup is already using/i,
    'Já existe uma preparação deste recomp em andamento. Espere ela terminar (ou cancele) e tente de novo.'
  ],
  [
    /certificate verify failed.*certificate has expired/i,
    'O download falhou por um certificado vencido no Windows (não é problema da internet).'
  ],
  [
    /certificate verify failed/i,
    'O download falhou na verificação do certificado do site.'
  ],
  [
    /use --prepare --game=/i,
    'O recomp não recebeu o arquivo do jogo para preparar.'
  ],
  [
    /needs the game, prod\.keys and the switch firmware/i,
    'A preparação precisa do jogo, do prod.keys e do firmware do Switch, e não achou o firmware. Escolha a pasta do firmware em Recomp > Pastas do Recomp > "4. Firmware do Switch" e tente de novo.'
  ],
  [/no space left on device/i, 'Falta espaço no disco.'],
  [
    /the download failed|download failed/i,
    'O download de um arquivo do recomp falhou.'
  ],
  [
    /permission denied|access is denied/i,
    'O Windows negou acesso a um arquivo.'
  ]
]

const ENGLISH_WORDS =
  /\b(the|your|you|and|from|with|of|is|are|was|for|this|that|game|files?|setup|failed|found|missing|not|copy|code|building|checking|getting|please|run|use|wait|it)\b/gi
const PORTUGUESE_HINTS =
  /[ãõçáéíóúâêô]|\b(não|você|seu|sua|jogo|arquivo|pasta|para|com|uma|um|de|da|em)\b/i

/** Texto em inglês? (duas ou mais palavras comuns de inglês e nada que pareça português) */
export function looksEnglish(text: string): boolean {
  if (PORTUGUESE_HINTS.test(text)) return false
  return (text.match(ENGLISH_WORDS) || []).length >= 2
}

/** Tradução conhecida de uma frase do recomp, ou undefined. */
export function knownRecompText(text: string): string | undefined {
  const clean = text.trim()
  for (const [pattern, replacement] of RULES) {
    const match = pattern.exec(clean)
    if (match)
      return typeof replacement === 'string' ? replacement : replacement(match)
  }
  return undefined
}

/**
 * Etapa (rótulo/`progress`) para mostrar no card e na linha do tempo, no idioma do Ghost.
 * Em inglês volta como veio; em português, o que não é conhecido vira `fallback`.
 */
export function localizeRecompStep(
  text: string | undefined,
  fallback = 'Preparando o jogo…',
  language: RecompTextLanguage = recompLanguage()
): string {
  if (!text) return fallback
  if (language !== 'pt') return text
  const known = knownRecompText(text)
  if (known) return known
  return looksEnglish(text) ? fallback : text
}

/**
 * Linhas finais que o recomp imprimiu, para o aviso de erro: em português, as conhecidas são traduzidas e o
 * bloco original fica abaixo, com um título dizendo que é a saída do recomp.
 */
export function localizeRecompLines(
  lines: string[],
  language: RecompTextLanguage = recompLanguage()
): string[] {
  if (language !== 'pt' || !lines.length) return lines
  const translated = [
    ...new Set(
      lines.map((line) => knownRecompText(line)).filter((t): t is string => !!t)
    )
  ]
  if (!lines.some(looksEnglish)) return lines
  return [...translated, 'Saída original do recomp (em inglês):', ...lines]
}

/**
 * Falha que vem de chaves ou firmware do Switch (o Ghost não achou, ou o setup do recomp não achou). Ao salvar
 * esses campos nas Pastas do Recomp, o Ghost tenta de novo uma vez os recomps que pararam por isso.
 */
export function isSwitchFilesError(text?: string): boolean {
  return /prod\.keys|title\.keys|header_key|firmware/i.test(text || '')
}
