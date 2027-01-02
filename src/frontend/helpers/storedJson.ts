import type { CustomStore } from 'frontend/types'

const cache = new Map<string, { raw: string; value: unknown }>()

/**
 * Lê um valor JSON do localStorage e só interpreta o texto de novo quando ele muda.
 *
 * A lista de lojas guarda os ícones embutidos (vários MB). Interpretá-la a cada cartão de jogo desenhado custava
 * segundos de processador e centenas de MB de lixo na memória.
 *
 * O resultado é compartilhado entre quem chama: NUNCA altere o objeto devolvido. Para gravar, altere uma cópia.
 * Lança o mesmo erro do JSON.parse se o texto estiver corrompido.
 */
export function readStoredJson<T>(key: string, fallback: T): T {
  const raw = localStorage.getItem(key)
  if (!raw) {
    cache.delete(key)
    return fallback
  }
  const known = cache.get(key)
  if (known?.raw === raw) return known.value as T
  const value = JSON.parse(raw) as T
  cache.set(key, { raw, value })
  return value
}

const NO_STORES: CustomStore[] = []
const NO_ASSIGNMENTS: Record<string, string> = {}

/** Lojas da biblioteca (somente leitura). */
export const readCustomStores = (fallback: CustomStore[] = NO_STORES) =>
  readStoredJson<CustomStore[]>('heroic_custom_stores', fallback)

/** Loja atribuída a cada jogo (somente leitura). */
export const readGameAssignments = () =>
  readStoredJson<Record<string, string>>(
    'heroic_game_assignments',
    NO_ASSIGNMENTS
  )
