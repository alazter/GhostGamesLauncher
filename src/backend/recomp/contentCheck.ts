/**
 * Reavaliação do conteúdo extra (DLCs) dos recomps instalados: o que está na pasta de ROMs e ficou de fora da
 * última preparação. O usuário não precisa saber se o jogo tem DLC: o Ghost confere sozinho ao abrir e quando a
 * pasta de ROMs muda, e prepara de novo uma vez por conjunto de arquivos (sem loop).
 */
import { basename } from 'path'
import type {
  RecompContentCheck,
  RecompEntry,
  RecompFoundDlc,
  RecompInstalled
} from 'common/types/recomp'
import { dlcNameFromFile, type SwitchDlc } from './switchGame'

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
