/**
 * O que o recomp pede ou aceita além do jogo base, tirado do texto do projeto (em inglês): o `needs` do catálogo,
 * os rótulos das entradas do recomplauncher.json e o README. Só regras de texto (sem IA, sem ler disco): versão e
 * Title ID da atualização, DLCs (nome e Title ID) e addons (módulos do sistema do PS4, firmware, chaves, pacotes
 * de textura, fontes...) com versão e onde ficam, quando o texto diz.
 */
export interface ContentFacts {
  updateVersions: string[]
  updateTitleIds: string[]
  dlcs: Array<{ name: string; titleId?: string }>
  addons: Array<{
    kind:
      | 'ps4-modules'
      | 'firmware'
      | 'keys'
      | 'textures'
      | 'fonts'
      | 'bios'
      | 'patch'
      | 'other'
    name: string
    version?: string
    location?: string
  }>
}

const uniq = <T>(list: T[], key: (item: T) => string = String) => {
  const seen = new Set<string>()
  return list.filter((item) => {
    const id = key(item).toLowerCase()
    if (!id || seen.has(id)) return false
    seen.add(id)
    return true
  })
}

const VERSION = String.raw`v?(\d+\.\d+(?:\.\d+){0,2})`

/** Title ID da atualização de um jogo de Switch: base + 0x800. */
export const updateTitleIdOf = (base: string) =>
  /^0[14]00[0-9A-F]{12}$/i.test(base)
    ? `${base.slice(0, 13)}800`.toUpperCase()
    : undefined

const ADDONS: Array<{
  kind: ContentFacts['addons'][number]['kind']
  name: string
  pattern: RegExp
}> = [
  {
    kind: 'ps4-modules',
    name: 'Módulos do sistema do PS4 (sys_modules)',
    pattern: /\b(system modules?|sys_?modules|sce_module|libSce\w+\.sprx)\b/i
  },
  {
    kind: 'firmware',
    name: 'Firmware do console',
    pattern: /\b(firmware|system update|PSVUPDAT|PS3UPDAT|\.PUP)\b/i
  },
  {
    kind: 'keys',
    name: 'Chaves do console',
    pattern: /\b(prod\.keys|title\.keys|disc key|\.dkey|keys\.txt)\b/i
  },
  {
    kind: 'textures',
    name: 'Pacote de texturas HD',
    pattern: /\b(texture pack|hd pack|hd textures?|texture replacements?)\b/i
  },
  { kind: 'fonts', name: 'Fontes do sistema', pattern: /\bsystem fonts?\b/i },
  { kind: 'bios', name: 'BIOS', pattern: /\bbios\b/i },
  {
    kind: 'patch',
    name: 'Patch',
    pattern:
      /\b[\w.-]+\.(?:ips|bps|xdelta|ups)\b|\b(english|translation) patch\b/i
  }
]

/** Frases do texto (uma por linha/ponto), sem Markdown. */
const sentencesOf = (text: string) =>
  String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`>#]+|(?<!\w)_+|_+(?!\w)/g, ' ')
    .split(/(?<!\b(?:e\.g|i\.e)\.)(?<=[.!?;])\s+|\n+/)
    .map((sentence) => sentence.replace(/\s+/g, ' ').trim())
    .filter(Boolean)

/** Onde o texto diz que o arquivo fica ("in user/sys_modules", "folder Contents/registered"). */
function locationIn(sentence: string): string | undefined {
  return (
    sentence.match(
      /\b(?:in|into|inside|under|to)\s+(?:the\s+|your\s+)?[`'"]?((?:[\w.-]+[\\/])+[\w.-]+|[\w.-]*(?:sys_modules|registered|textures|mods|fonts|bios)[\w.-]*)[`'"]?/i
    )?.[1] || sentence.match(/\(((?:[\w.-]+[\\/])+[\w.-]+)\)/)?.[1]
  )
}

/**
 * Lê o texto e devolve o que o recomp pede além do jogo. `baseTitleId`: Title ID do jogo base (Switch), para a
 * atualização (base+0x800). `ignoreVersions`: versões do próprio recomp, para não confundir.
 */
export function contentFactsFromText(
  text?: string,
  baseTitleId?: string,
  ignoreVersions: string[] = []
): ContentFacts {
  const ignore = new Set(ignoreVersions.map((v) => v.replace(/^v/i, '')))
  const facts: ContentFacts = {
    updateVersions: [],
    updateTitleIds: [],
    dlcs: [],
    addons: []
  }
  for (const sentence of sentencesOf(text || '')) {
    // Atualização: "the 1.3.0 update", "update 3.0.3", "updated to version 1.9.0", "with the v4.0.0 update".
    for (const match of sentence.matchAll(
      new RegExp(
        String.raw`\b(?:update[ds]?\s+(?:to\s+)?(?:version\s+)?${VERSION}|${VERSION}\s+update|patch(?:ed)?\s+(?:to\s+)?${VERSION})\b`,
        'gi'
      )
    )) {
      const version = match[1] || match[2] || match[3]
      if (version && !ignore.has(version)) facts.updateVersions.push(version)
    }
    // Title ID citado perto de "update": é o da atualização (termina em 800 no Switch).
    for (const id of sentence.match(/\b0[14]00[0-9A-F]{9}800\b/gi) || [])
      facts.updateTitleIds.push(id.toUpperCase())
    // DLCs: "the Hidden Treasure of Area Zero DLC", "DLC: Pulse of the Ancients", Title ID de DLC (…1xxx).
    if (
      /\b(dlc|add-?on content|expansion pass|season pass)\b/i.test(sentence)
    ) {
      const ids = (
        sentence.match(/\b0[14]00[0-9A-F]{8}[1-9A-F][0-9A-F]{3}\b/gi) || []
      )
        .filter((id) => !/800$/i.test(id))
        .map((id) => id.toUpperCase())
      const NAME = String.raw`((?:[A-Z][\w'’:-]*(?:\s+(?:of|the|and|in|to|from)\s+|\s)?){1,8})`
      const examples = [
        ...sentence.matchAll(
          new RegExp(
            String.raw`\b(?:e\.g\.|like|such as|including|DLC:)\s+(?:the\s+)?` +
              NAME,
            'g'
          )
        )
      ]
      const names = (
        examples.length
          ? examples
          : [
              ...sentence.matchAll(
                /\b(?:the\s+)?((?:[A-Z][\w'’:-]*\s){1,8})(?:DLC|add-?on)\b/g
              )
            ]
      )
        .map((match) => match[1].trim().replace(/[.,:;]$/, ''))
        .filter(
          (name) =>
            name.length > 3 &&
            !/^(Your|The|A|An|Optional|Separately|Nintendo|Switch|Additional)$/i.test(
              name
            )
        )
      for (const [index, name] of names.entries())
        facts.dlcs.push({ name, titleId: ids[index] })
      if (!names.length)
        for (const id of ids) facts.dlcs.push({ name: 'DLC', titleId: id })
    }
    for (const addon of ADDONS)
      if (addon.pattern.test(sentence))
        facts.addons.push({
          kind: addon.kind,
          name: addon.name,
          version:
            addon.kind === 'firmware' || addon.kind === 'ps4-modules'
              ? sentence.match(new RegExp(String.raw`\b${VERSION}\b`))?.[1]
              : undefined,
          location: locationIn(sentence)
        })
  }
  facts.updateVersions = uniq(facts.updateVersions)
  const updateId = baseTitleId ? updateTitleIdOf(baseTitleId) : undefined
  if (updateId && facts.updateVersions.length)
    facts.updateTitleIds.push(updateId)
  facts.updateTitleIds = uniq(facts.updateTitleIds)
  facts.dlcs = uniq(facts.dlcs, (dlc) => dlc.titleId || dlc.name)
  facts.addons = uniq(facts.addons, (addon) => addon.kind)
  return facts
}

export const hasContentFacts = (facts?: ContentFacts) =>
  !!facts &&
  !!(
    facts.updateVersions.length ||
    facts.updateTitleIds.length ||
    facts.dlcs.length ||
    facts.addons.length
  )

/** Junta fatos de várias fontes (needs, entradas, README) sem repetir. */
export function mergeContentFacts(
  ...list: Array<ContentFacts | undefined>
): ContentFacts {
  const all = list.filter(Boolean) as ContentFacts[]
  return {
    updateVersions: uniq(all.flatMap((facts) => facts.updateVersions)),
    updateTitleIds: uniq(all.flatMap((facts) => facts.updateTitleIds)),
    dlcs: uniq(
      all.flatMap((facts) => facts.dlcs),
      (dlc) => dlc.titleId || dlc.name
    ),
    addons: uniq(
      all.flatMap((facts) => facts.addons),
      (addon) => addon.kind
    )
  }
}

/** Linhas em português para a tela do recomp. */
export function contentFactLines(facts: ContentFacts): string[] {
  const lines: string[] = []
  if (facts.updateVersions.length)
    lines.push(
      `Atualização: ${facts.updateVersions.join(' ou ')}${facts.updateTitleIds.length ? ` [${facts.updateTitleIds.join(', ')}]` : ''}`
    )
  if (facts.dlcs.length)
    lines.push(
      `DLC: ${facts.dlcs.map((dlc) => `${dlc.name}${dlc.titleId ? ` [${dlc.titleId}]` : ''}`).join('; ')}`
    )
  for (const addon of facts.addons)
    lines.push(
      `${addon.name}${addon.version ? ` ${addon.version}` : ''}${addon.location ? ` (em ${addon.location})` : ''}`
    )
  return lines
}
