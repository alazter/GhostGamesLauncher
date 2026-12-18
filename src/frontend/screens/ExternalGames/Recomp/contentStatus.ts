import type {
  RecompContentNeed,
  RecompInstalled,
  RecompListItem
} from 'common/types/recomp'
import { mergeContentFacts } from 'common/recompContentFacts'

export interface ContentLine {
  need: RecompContentNeed
  /**
   * found: o Ghost usou o arquivo. missing: faltou na última preparação. unused: está na pasta de ROMs e ainda
   * não foi aplicado. undeclared: DLC do jogo que o recomp não declara aceitar. unchecked: ainda não procurado.
   * info: o que o recomp pede (jogo base, chaves) sem conferência própria.
   */
  state: 'found' | 'missing' | 'unused' | 'undeclared' | 'unchecked' | 'info'
  /** Arquivo usado ou achado (nome). */
  file?: string
}

export interface ContentStatus {
  lines: ContentLine[]
  /** Falta algo que o recomp aceita, ou há conteúdo na pasta de ROMs ainda não aplicado. */
  incomplete: boolean
  /** Conteúdo achado e ainda não aplicado: "Preparar de novo" resolve. */
  actionable: boolean
  /** Instalado antes de o Ghost procurar atualização/DLC: falta conferir. */
  unchecked: boolean
  /** Pasta onde o Ghost procura (pasta de ROMs). */
  romsDirectory?: string
  /** O Ghost já está preparando de novo por conta própria. */
  autoPreparing: boolean
  /** A preparação automática com esse conteúdo falhou: fica só o aviso. */
  autoFailed: boolean
}

const fileName = (path?: string) => path?.split(/[\\/]/).pop()

/**
 * Etiquetas "compatível com atualização / DLC / addon" dos detalhes do jogo, antes de baixar: o que o recomp
 * aceita além do jogo base, com versão e nome da DLC quando o projeto diz.
 */
export function compatibilityTags(item: RecompListItem): string[] {
  const facts = mergeContentFacts(item.contentFacts, item.readmeContentFacts)
  const needs = item.contentNeeds || []
  const tags: string[] = []
  const updates = needs.filter((need) => need.kind === 'update')
  const versions = [
    ...new Set([
      ...updates.flatMap((need) => need.versions || []),
      ...facts.updateVersions
    ])
  ]
  if (updates.length || versions.length)
    tags.push(
      `⬆ Compatível com atualização${versions.length ? ` ${versions.join(' ou ')}` : ''}${updates.some((need) => !need.optional) ? ' (obrigatória)' : ''}`
    )
  const dlcNames = [
    ...new Set(
      [
        ...facts.dlcs.map((dlc) => dlc.name),
        ...needs
          .filter((need) => need.kind === 'dlc' && need.id !== 'aoc')
          .map((need) => need.name || '')
      ].filter((name) => name && name !== 'DLC')
    )
  ]
  if (dlcNames.length)
    tags.push(`🧩 Compatível com DLC: ${dlcNames.join(', ')}`)
  else if (facts.dlcs.length || needs.some((need) => need.kind === 'dlc'))
    tags.push('🧩 Compatível com DLC')
  for (const addon of facts.addons)
    if (!['keys', 'bios', 'firmware'].includes(addon.kind))
      tags.push(
        `➕ Addon: ${addon.name}${addon.version ? ` ${addon.version}` : ''}`
      )
  return tags
}

/** Texto curto, em PT-BR, de um item que o recomp aceita, com ID do título, versão e formatos. */
export function needText(need: RecompContentNeed): string {
  const versions = need.versions?.length ? need.versions.join(' ou ') : ''
  const id = need.titleId ? ` [${need.titleId}]` : ''
  const formats = need.extensions?.length
    ? ` (.${need.extensions.join('/.')}${need.acceptsFolder ? ' ou pasta extraída' : ''})`
    : need.acceptsFolder
      ? ' (pasta extraída)'
      : ''
  switch (need.kind) {
    case 'game':
      return `Jogo ${need.name || ''}${id}${versions ? ` na versão ${versions}` : ''}${formats}`
    case 'game-version':
      return `Jogo na versão ${versions || 'pedida pelo recomp'}`
    case 'update':
      return `Atualização ${versions || 'do jogo'}${id}${formats}`
    case 'dlc':
      return `${need.id === 'aoc' ? 'DLCs do jogo' : `DLC ${need.name || 'do jogo'}`}${id}${formats}`
    case 'keys':
      return `Chaves do console: ${need.name || need.label || 'prod.keys'}`
    default:
      return `${need.label || need.id || 'Arquivo extra'}${formats}`
  }
}

/** Recomp instalado com conteúdo faltando ou ainda não aplicado (card na página de Downloads). */
export function needsContentAttention(installed: RecompInstalled): boolean {
  return Boolean(
    installed.prepared &&
    (installed.contentCheck?.unusedDlcs.length ||
      installed.missing?.some((need) => !need.optional))
  )
}

/** Resumo de uma linha do que falta ou não foi aplicado (card de Downloads). */
export function contentSummary(installed: RecompInstalled): string {
  const unused = installed.contentCheck?.unusedDlcs || []
  if (unused.length)
    return `DLC na pasta de ROMs ainda não aplicada: ${unused.map((dlc) => `${dlc.name} [${dlc.titleId.toUpperCase()}]`).join('; ')}. Prepare de novo para instalar.`
  const missing = (installed.missing || []).map(needText)
  return missing.length
    ? `Falta para a instalação completa: ${missing.join('; ')}. Coloque o arquivo na pasta de ROMs (${installed.contentCheck?.romsDirectory || 'configurada no Ghost'}).`
    : ''
}

/**
 * Situação do jogo base, atualização, DLCs, chaves e outras entradas de um recomp instalado: o que o Ghost usou,
 * o que falta, o que está na pasta de ROMs sem ter sido aplicado e o que ainda não foi conferido.
 */
export function contentStatus(item: RecompListItem): ContentStatus | undefined {
  const installed = item.installed
  const needs = item.contentNeeds || []
  if (!installed) return undefined
  const check = installed.contentCheck
  if (!needs.length && !check?.undeclaredDlcs.length) return undefined
  const missing = installed.missing || []
  const isMissing = (need: RecompContentNeed) =>
    missing.find(
      (item) => item.kind === need.kind && (item.id || '') === (need.id || '')
    )
  const lines: ContentLine[] = []
  for (const need of needs) {
    const gone = isMissing(need)
    if (gone) {
      lines.push({
        need: { ...need, label: gone.label || need.label },
        state: 'missing'
      })
      continue
    }
    if (need.kind === 'game') {
      lines.push({ need, state: 'found', file: fileName(installed.rom) })
      continue
    }
    if (need.kind === 'game-version') continue // versão errada trava a preparação: já aparece como erro
    const used = need.id ? installed.inputs?.[need.id] : undefined
    if (used) {
      lines.push({ need, state: 'found', file: fileName(used) })
      // DLCs extras do mesmo argumento (--dlc repetido): "dlc#2", "dlc#3"…
      for (const [key, path] of Object.entries(installed.inputs || {}))
        if (key.startsWith(`${need.id}#`))
          lines.push({
            need: { ...need, id: key, name: undefined },
            state: 'found',
            file: fileName(path)
          })
      continue
    }
    if (need.id === 'aoc' && installed.dlcs?.length) {
      lines.push({ need, state: 'found', file: installed.dlcs.join(' + ') })
      continue
    }
    if (need.kind === 'keys' || need.kind === 'other') {
      lines.push({ need, state: need.kind === 'other' ? 'unchecked' : 'info' })
      continue
    }
    // Atualização obrigatória sem registro e jogo pronto: veio dentro do pacote ou da pasta montada.
    if (need.kind === 'update' && !need.optional && installed.prepared) continue
    // DLC achada pela reavaliação: entra como "não aplicada" logo abaixo.
    if (need.kind === 'dlc' && check?.unusedDlcs.length) continue
    lines.push({
      need,
      state: check && need.kind === 'dlc' ? 'missing' : 'unchecked'
    })
  }
  // Atualização/DLC que impediu ou ficou fora da preparação (ex.: Jamboree pede a 2.3.0; DLC recusada).
  for (const gone of missing)
    if (
      !lines.some(
        (line) => line.need.kind === gone.kind && line.need.id === gone.id
      )
    )
      lines.push({ need: gone, state: 'missing' })
  for (const dlc of check?.unusedDlcs || [])
    lines.push({
      need: {
        kind: 'dlc',
        name: dlc.name,
        titleId: dlc.titleId.toUpperCase(),
        optional: true
      },
      state: 'unused',
      file: fileName(dlc.path)
    })
  for (const dlc of check?.undeclaredDlcs || [])
    lines.push({
      need: {
        kind: 'dlc',
        name: dlc.name,
        titleId: dlc.titleId.toUpperCase(),
        optional: true
      },
      state: 'undeclared',
      file: fileName(dlc.path)
    })
  if (!lines.length) return undefined
  const auto = installed.autoContent
  return {
    lines,
    incomplete: lines.some(
      (line) => line.state === 'missing' || line.state === 'unused'
    ),
    actionable: lines.some((line) => line.state === 'unused'),
    unchecked: lines.some(
      (line) => line.state === 'unchecked' && line.need.kind !== 'other'
    ),
    romsDirectory: check?.romsDirectory,
    autoPreparing: auto?.status === 'queued',
    autoFailed: auto?.status === 'failed' && !!check?.unusedDlcs.length
  }
}
