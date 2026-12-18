import i18next from 'i18next'
import type { RecompEntry } from 'common/types/recomp'
import { localizeRecompLabel } from 'common/recompLabel'

export interface CompatibleRomInfo {
  /** Descrição principal da ROM compatível (do recomplauncher.json do projeto). */
  description?: string
  /** Metadados objetivos extras para busca (dumps, IDs/seriais, Build IDs, formatos). */
  details: string[]
  /** Texto corrido pronto para tooltip / fallback. */
  plainText: string
}

type CompatibleRomSource = Pick<
  RecompEntry,
  | 'romLabel'
  | 'needs'
  | 'romDumps'
  | 'romIds'
  | 'romNupBuildIds'
  | 'romExtensions'
  | 'romAcceptsFolder'
  | 'originName'
  | 'romFacts'
> &
  Partial<Pick<RecompEntry, 'romCheckFile' | 'romVersions' | 'origin'>> & {
    game?: string
  }

export { romFactsFromText } from 'common/recompRomFacts'
import { romFactLines, romFactsFromText } from 'common/recompRomFacts'

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/**
 * Monta um resumo claro e objetivo da ROM compatível para o usuário saber exatamente
 * qual versão, região, dump, ID/serial ou formato procurar quando a ROM atual não
 * confere ou não foi encontrada.
 */
export function buildCompatibleRomInfo(
  item: CompatibleRomSource,
  language: string = i18next.language || 'en'
): CompatibleRomInfo {
  const romLabel = item.romLabel?.trim() || ''
  const needs = item.needs?.trim() || ''

  let description: string | undefined
  if (romLabel && needs) {
    // Quando romLabel é só um rótulo curto (ex.: "Disc 1"), combina com `needs`.
    if (
      romLabel.length < 18 &&
      needs.length > romLabel.length &&
      !needs.toLowerCase().includes(romLabel.toLowerCase())
    ) {
      description = `${needs} (${romLabel})`
    } else {
      description = romLabel
    }
  } else {
    description = romLabel || needs || undefined
  }

  const descLower = (description || '').toLowerCase()
  const descNorm = normalizeToken(description || '')
  const details: string[] = []

  // 1. Dumps / versões específicas aceitas (ex.: "USA (Rev 1)", "Japan Rev A (.z64)").
  const dumpNames = [
    ...new Set(
      (item.romDumps || [])
        .map((d) => d.name?.trim())
        .filter((name): name is string => Boolean(name))
    )
  ].filter((name) => !descNorm.includes(normalizeToken(name)))
  if (dumpNames.length > 0) {
    const shown = dumpNames.slice(0, 4)
    const suffix =
      dumpNames.length > shown.length
        ? ` (+${dumpNames.length - shown.length})`
        : ''
    details.push(`Versões aceitas: ${shown.join(', ')}${suffix}`)
  }

  // 2. Title IDs / Game IDs / Seriais (ex.: 01006FE013472000, SCUS-94900, BLUS31197).
  const missingIds = [
    ...new Set(
      (item.romIds || [])
        .map((id) => id.trim())
        .filter((id) => Boolean(id) && !descNorm.includes(normalizeToken(id)))
    )
  ]
  if (missingIds.length > 0) {
    const shown = missingIds.slice(0, 4)
    const suffix =
      missingIds.length > shown.length
        ? ` (+${missingIds.length - shown.length})`
        : ''
    details.push(`ID esperado: ${shown.join(', ')}${suffix}`)
  }

  // 3. Build IDs de exefs/main (ex.: check.nup_build_id em Switch / Switch 2).
  const missingBuildIds = [
    ...new Set(
      (item.romNupBuildIds || [])
        .map((id) => id.trim())
        .filter((id) => Boolean(id) && !descNorm.includes(normalizeToken(id)))
    )
  ]
  if (missingBuildIds.length > 0) {
    details.push(`Build ID: ${missingBuildIds.slice(0, 3).join(', ')}`)
  }

  // 3b. O que o texto do projeto diz com precisão (serial, versão, Build ID, região, hash), mesmo sem tradução,
  // mais o que o Ghost leu no README do projeto (item.romFacts), quando o catálogo é vago.
  const facts = romFactsFromText([romLabel, needs].filter(Boolean).join(' '))
  const shownIds = new Set(
    [...(item.romIds || []), ...(item.romNupBuildIds || [])].map(normalizeToken)
  )
  facts.serials = facts.serials.filter(
    (id) => !shownIds.has(normalizeToken(id))
  )
  facts.titleIds = facts.titleIds.filter(
    (id) => !shownIds.has(normalizeToken(id))
  )
  facts.buildIds = facts.buildIds.filter(
    (id) => !shownIds.has(normalizeToken(id))
  )
  facts.formats = []
  // Versão exigida pela atualização do recomplauncher.json (GT7: 1.71), mesmo quando o texto do jogo não diz.
  facts.versions = [
    ...new Set([...facts.versions, ...(item.romVersions || [])])
  ]
  const seen = new Set(details.map((line) => line.split(':')[0]))
  for (const line of [...romFactLines(facts), ...(item.romFacts || [])]) {
    const key = line.split(':')[0]
    if (seen.has(key)) continue
    seen.add(key)
    details.push(line)
  }
  // Pasta do jogo extraído (PS4: eboot.bin + sce_sys): diz o que tem dentro, e que o .zip/.7z serve.
  if (item.romCheckFile && item.romAcceptsFolder) {
    const ps =
      /^ps[45]$/i.test(item.origin || '') ||
      /eboot\.bin/i.test(item.romCheckFile)
    details.push(
      `Pasta do jogo: a que tem ${item.romCheckFile}${ps ? ' e sce_sys' : ''}${item.romVersions?.length ? ` (já na versão ${item.romVersions[0]}, ou a atualização em pasta separada)` : ''}; .zip/.7z com ela dentro também serve, o Ghost extrai e acha sozinho`
    )
  }
  if (
    !item.romFacts?.length &&
    !item.romVersions?.length &&
    /exact versions? (?:are |is )?in the readme/i.test(needs + romLabel)
  )
    details.push('Versões exatas: veja o README do projeto (GitHub)')

  // 4. Formatos / extensões aceitas (só quando alguma extensão ou pasta ainda não aparece no texto).
  const exts = [
    ...new Set(
      (item.romExtensions || [])
        .map((ext) => ext.trim().replace(/^\./, '').toLowerCase())
        .filter(Boolean)
    )
  ]
  const extsMissingFromDesc = exts.some((ext) => !descLower.includes(`.${ext}`))
  const folderMissingFromDesc =
    Boolean(item.romAcceptsFolder) &&
    !/\b(folder|pasta|extracted|extra[ií]da)\b/i.test(descLower)
  if (
    (exts.length > 0 && extsMissingFromDesc) ||
    (item.romAcceptsFolder && folderMissingFromDesc) ||
    !description
  ) {
    const extList = exts.map((ext) => `.${ext}`).join(', ')
    if (extList && item.romAcceptsFolder) {
      details.push(`Formatos: ${extList} ou pasta extraída`)
    } else if (extList) {
      details.push(`Formatos: ${extList}`)
    } else if (item.romAcceptsFolder) {
      details.push('Formatos: pasta extraída')
    }
  }

  // Nem o catálogo nem o README dizem a versão/região: avisa onde conferir, em vez de ficar só no "a sua cópia".
  if (
    !details.some((line) => !line.startsWith('Formato')) &&
    !/\b(usa|europe|pal|japan|ntsc|v?\d+\.\d+)\b/i.test(description || '')
  )
    details.push(
      'O projeto não informa região nem versão: confira o README do projeto antes de procurar a ROM'
    )

  // Ghost em português: a descrição em inglês do projeto vira português; o original fica só na dica (plainText).
  const original = description
  description = localizeRecompLabel(description, language, item.game)
  const parts = [description, ...details].filter(Boolean)
  return {
    description,
    details,
    plainText:
      original && original !== description
        ? [...parts, `Texto original do projeto: ${original}`].join(' · ')
        : parts.join(' · ')
  }
}
