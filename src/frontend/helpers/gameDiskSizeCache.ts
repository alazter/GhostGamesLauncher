/**
 * Cache do "Tamanho em disco" mostrado nas configurações do jogo (Biblioteca).
 *
 * Medir a pasta do jogo significa percorrer milhares de arquivos, então o valor
 * fica salvo aqui e aparece na hora ao abrir as configurações. A medição real só
 * roda de novo (em segundo plano, no processo principal) quando:
 *  - não há valor salvo para esse jogo;
 *  - a pasta do jogo mudou (jogo movido/reinstalado em outro lugar);
 *  - o jogo foi instalado, atualizado, reparado, movido ou extraído
 *    (invalidado pelo evento de status em GlobalState);
 *  - o valor salvo tem mais de MAX_AGE_MS (mods/saves adicionados à mão);
 *  - o usuário clica no card para recalcular.
 *
 * Cuidado com desgaste de disco: o mapa é pequeno (um número por jogo), fica em
 * memória e só é gravado no localStorage quando um valor muda de fato, com
 * limite de entradas.
 */

import type { Status } from 'common/types'

/** Status que alteram os arquivos do jogo e por isso invalidam o tamanho salvo. */
export const GAME_DISK_SIZE_CHANGING_STATUSES: Status[] = [
  'installing',
  'importing',
  'updating',
  'uninstalling',
  'repairing',
  'moving',
  'extracting',
  'redist'
]

const STORAGE_KEY = 'ghost.gameDiskSizeCache.v1'
const MAX_ENTRIES = 600
export const GAME_DISK_SIZE_MAX_AGE_MS = 24 * 60 * 60 * 1000

interface Entry {
  dir: string
  bytes: number
  at: number
  dirty?: boolean
}

let memory: Record<string, Entry> | null = null

function load(): Record<string, Entry> {
  if (memory) return memory
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    memory = parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    memory = {}
  }
  return memory as Record<string, Entry>
}

function save() {
  const map = load()
  const keys = Object.keys(map)
  if (keys.length > MAX_ENTRIES) {
    keys
      .sort((a, b) => (map[a].at || 0) - (map[b].at || 0))
      .slice(0, keys.length - MAX_ENTRIES)
      .forEach((k) => delete map[k])
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    // localStorage cheio/indisponível: o cache segue só em memória.
  }
}

const normDir = (dir: string) =>
  dir
    .replace(/[\\/]+$/, '')
    .replace(/\//g, '\\')
    .toLowerCase()

export function gameDiskSizeKey(runner: string | undefined, appName: string) {
  return `${runner || 'unknown'}:${appName}`
}

/** Valor salvo para esse jogo nessa pasta (null se não houver ou a pasta mudou). */
export function getCachedGameDiskSize(
  key: string,
  dir: string
): { bytes: number; stale: boolean } | null {
  const entry = load()[key]
  if (!entry || !dir || entry.dir !== normDir(dir) || !(entry.bytes > 0)) {
    return null
  }
  const stale =
    Boolean(entry.dirty) || Date.now() - entry.at > GAME_DISK_SIZE_MAX_AGE_MS
  return { bytes: entry.bytes, stale }
}

export function setCachedGameDiskSize(key: string, dir: string, bytes: number) {
  if (!dir || !(bytes > 0)) return
  const map = load()
  const prev = map[key]
  const nd = normDir(dir)
  const now = Date.now()
  // Mesmo valor e mesma pasta: só renova a data em memória; grava no disco no
  // máximo uma vez a cada 6h por jogo para não reescrever à toa.
  if (prev && prev.dir === nd && prev.bytes === bytes && !prev.dirty) {
    const persistAgain = now - prev.at > 6 * 60 * 60 * 1000
    prev.at = now
    if (persistAgain) save()
    return
  }
  map[key] = { dir: nd, bytes, at: now }
  save()
}

/** Marca o valor como desatualizado (mantém o número para mostrar até remedir). */
export function invalidateGameDiskSize(key: string) {
  const entry = load()[key]
  if (!entry || entry.dirty) return
  entry.dirty = true
  save()
}

export function removeCachedGameDiskSize(key: string) {
  const map = load()
  if (!(key in map)) return
  delete map[key]
  save()
}
