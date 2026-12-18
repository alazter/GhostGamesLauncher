/**
 * Reavaliação do conteúdo extra (DLCs) dos recomps instalados: o que está na pasta de ROMs e ficou de fora da
 * última preparação. O usuário não precisa saber se o jogo tem DLC: o Ghost confere sozinho ao abrir e quando a
 * pasta de ROMs muda, e prepara de novo uma vez por conjunto de arquivos (sem loop).
 */
import { basename } from 'path'
import type {
  RecompContentCheck,
  RecompContentNeed,
  RecompContentPreviewItem,
  RecompEntry,
  RecompFoundDlc,
  RecompInstalled
} from 'common/types/recomp'
import { dlcNameFromFile, type SwitchDlc } from './switchGame'
import { mergeContentFacts } from 'common/recompContentFacts'

/** O recomp declara receber DLC (entrada `switch-dlc` ou pastas aocN). */
export const acceptsDlc = (entry: RecompEntry) =>
  !!entry.romSwitchFs?.dlcFolders ||
  !!entry.autoInputs?.some((input) => input.kind === 'switch-dlc')

/** Quantas DLCs o recomp recebe: todas (aocN ou `--dlc` repetido) ou uma por entrada de DLC. */
function dlcSlots(entry: RecompEntry, installed: RecompInstalled) {
  if (entry.romSwitchFs?.dlcFolders || installed.multiDlc) return Infinity
  return (entry.autoInputs || []).filter((input) => input.kind === 'switch-dlc')
    .length
}

const sameFile = (a: string, b: string) =>
  a.replace(/\//g, '\\').toLowerCase() === b.replace(/\//g, '\\').toLowerCase()

export function evaluateContent(
  entry: RecompEntry,
  installed: RecompInstalled,
  found: SwitchDlc[],
  romsDirectory: string,
  now = new Date()
): RecompContentCheck {
  const asFound = (dlc: SwitchDlc): RecompFoundDlc => ({
    path: dlc.path,
    titleId: dlc.titleId,
    name: dlcNameFromFile(dlc.path)
  })
  const check: RecompContentCheck = {
    checkedAt: now.toISOString(),
    romsDirectory,
    unusedDlcs: [],
    undeclaredDlcs: []
  }
  if (!found.length) return check
  if (!acceptsDlc(entry)) {
    check.undeclaredDlcs = found.map(asFound)
    return check
  }
  const usedPaths = Object.entries(installed.inputs || {})
    .filter(([key]) =>
      (entry.autoInputs || []).some(
        (input) => input.kind === 'switch-dlc' && key.split('#')[0] === input.id
      )
    )
    .map(([, path]) => path)
  // Pastas aocN montadas: o número é o final do ID da DLC.
  const aoc = new Set(
    (installed.dlcs || []).map((folder) => Number(/\d+$/.exec(folder)?.[0]))
  )
  const used = (dlc: SwitchDlc) =>
    usedPaths.some((path) => sameFile(path, dlc.path)) ||
    aoc.has(Number(BigInt(`0x${dlc.titleId}`) & BigInt(0xfff)))
  // DLC que o recomp já recusou numa preparação: não conta como "não usada" de novo.
  const refused = new Set(
    (installed.missing || [])
      .filter(
        (need) => need.kind === 'dlc' && /não aceitou/.test(need.label || '')
      )
      .map((need) => /não aceitou (.+)$/.exec(need.label || '')?.[1] || '')
  )
  const free = Math.max(0, dlcSlots(entry, installed) - usedPaths.length)
  check.unusedDlcs = found
    .filter((dlc) => !used(dlc) && !refused.has(basename(dlc.path)))
    .slice(0, free === Infinity ? undefined : free)
    .map(asFound)
  return check
}

/** Assinatura do conteúdo novo: os arquivos que motivariam preparar de novo. */
export const contentSignature = (check: RecompContentCheck) =>
  check.unusedDlcs
    .map((dlc) => dlc.path.toLowerCase())
    .sort()
    .join('|')

/**
 * Recomp que parou porque faltava a atualização aceita: com atualização nova na pasta de ROMs (assinatura
 * diferente da última tentativa) tenta de novo uma vez ('queue'). Sem registro ainda, só guarda o que já existe
 * ('remember'), porque com esses arquivos já falhou.
 */
export function updateRetry(
  installed: RecompInstalled,
  candidates: string[],
  failure: string | undefined,
  options: { running: boolean; busy: boolean }
): 'queue' | 'remember' | undefined {
  if (options.running || options.busy) return undefined
  if (installed.prepared || !installed.rom) return undefined
  const updateFailed =
    /atualiza/i.test(failure || '') ||
    !!installed.missing?.some(
      (need) => need.kind === 'update' && !need.optional
    )
  if (!updateFailed) return undefined
  const signature = candidates
    .map((path) => path.toLowerCase())
    .sort()
    .join('|')
  if (!signature) return undefined
  if (!installed.autoUpdate) return 'remember'
  return installed.autoUpdate.signature === signature ? undefined : 'queue'
}

/**
 * Preparar de novo sozinho? Só com conteúdo aceito e não usado, jogo pronto e fechado, nada na fila e uma vez
 * por conjunto de arquivos: com a mesma assinatura (já tentada, deu certo ou não) fica só o aviso.
 */
export function shouldAutoPrepare(
  installed: RecompInstalled,
  check: RecompContentCheck,
  options: { running: boolean; busy: boolean }
): boolean {
  if (options.running || options.busy) return false
  if (!installed.prepared || !installed.rom) return false
  const signature = contentSignature(check)
  if (!signature) return false
  return installed.autoContent?.signature !== signature
}

/** Addons que outros passos do Ghost já resolvem (chaves, BIOS, firmware, módulos do PS4): não entram na pergunta. */
const HANDLED_ADDONS = new Set(['keys', 'bios', 'firmware', 'ps4-modules'])

/**
 * Antes de instalar: atualização, DLCs e addons que o recomp aceita e que não estão na pasta de ROMs, com o nome
 * exato de cada um (nome da DLC, versão da atualização, ID do título). `switchBase`: ID do jogo base de Switch;
 * com ele o Ghost confere a pasta de ROMs (`updates`/`dlcs` achados). Sem ele (outras plataformas) o que o
 * recomp cita sai como "não conferido", nunca é descartado.
 */
export function previewContent(
  entry: RecompEntry,
  found: { switchBase?: string; updates: string[]; dlcs: SwitchDlc[] }
): RecompContentPreviewItem[] {
  const facts = mergeContentFacts(entry.contentFacts, entry.readmeContentFacts)
  const needs = entry.contentNeeds || []
  const manual = new Set((entry.manualInputs || []).map((input) => input.id))
  const checked = !!found.switchBase
  const state = (present: boolean): RecompContentPreviewItem['state'] | null =>
    !checked ? 'unchecked' : present ? null : 'missing'
  const items: RecompContentPreviewItem[] = []
  const push = (
    item: Omit<RecompContentPreviewItem, 'state'>,
    present: boolean
  ) => {
    const s = state(present)
    if (s && !items.some((other) => other.name === item.name))
      items.push({ ...item, state: s })
  }
  const id = (value?: string) => (value ? ` [${value.toUpperCase()}]` : '')

  // Atualização: a entrada do recomplauncher.json ou a versão citada no texto do projeto.
  const updates: RecompContentNeed[] = needs.filter(
    (need) => need.kind === 'update' && !manual.has(need.id || '')
  )
  if (!updates.length && facts.updateVersions.length)
    updates.push({
      kind: 'update',
      versions: facts.updateVersions,
      titleId: facts.updateTitleIds[0],
      optional: true
    })
  for (const need of updates)
    push(
      {
        kind: 'update',
        name: `Atualização ${need.versions?.length ? need.versions.join(' ou ') : 'do jogo'}${id(need.titleId || facts.updateTitleIds[0])}`,
        detail: need.label,
        optional: need.optional
      },
      found.updates.length > 0
    )

  // DLCs com nome/ID citados no texto; sem nome, a entrada de DLC do recomp.
  const has = (titleId?: string) =>
    titleId
      ? found.dlcs.some(
          (dlc) => dlc.titleId.toLowerCase() === titleId.toLowerCase()
        )
      : found.dlcs.length > 0
  for (const dlc of facts.dlcs)
    push(
      {
        kind: 'dlc',
        name: `DLC ${dlc.name === 'DLC' ? 'do jogo' : dlc.name}${id(dlc.titleId)}`,
        optional: true
      },
      has(dlc.titleId)
    )
  if (!facts.dlcs.length)
    for (const need of needs.filter((need) => need.kind === 'dlc'))
      push(
        {
          kind: 'dlc',
          name:
            need.id === 'aoc' || !need.name
              ? `DLCs do jogo${need.titleId ? ` [${need.titleId}]` : ''}`
              : `DLC ${need.name}${need.titleId ? ` [${need.titleId}]` : ''}`,
          detail: need.label,
          optional: true
        },
        found.dlcs.length > 0
      )

  // Addons citados (pacote de texturas, patch, fontes...) e entradas extras que o Ghost não preenche sozinho.
  for (const addon of facts.addons)
    if (!HANDLED_ADDONS.has(addon.kind))
      items.push({
        kind: 'addon',
        name: `${addon.name}${addon.version ? ` ${addon.version}` : ''}`,
        detail: addon.location ? `em ${addon.location}` : undefined,
        optional: true,
        state: 'unchecked'
      })
  for (const need of needs)
    if (need.kind === 'other' && !manual.has(need.id || ''))
      items.push({
        kind: 'addon',
        name: need.label || need.id || 'Arquivo extra',
        optional: need.optional,
        state: 'unchecked'
      })
  return items
}
