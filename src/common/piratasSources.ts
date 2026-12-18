/**
 * Fontes externas cujos jogos instalados vão por padrão para a loja "Piratas"
 * (ou loja padrão de download configurada pelo usuário), podendo ser realocados
 * posteriormente para qualquer outra loja pelo usuário sem sobrescrita.
 */
export const PIRATAS_DEFAULT_STORE_SOURCES = [
  'anker',
  'steamrip',
  'online-fix',
  'ankergames',
  'gamebounty',
  'zeigames',
  'kryo',
  'astralgames',
  'steamunderground',
  'ziperto',
  'wiiudownloader',
  'orbispatches',
  'dlpsgame',
  'retrovault',
  'vimm'
] as const

export function isPiratasDefaultStoreSource(
  providerId?: string | null,
  providerName?: string | null
): boolean {
  const idLower = (providerId || '').toLowerCase()
  const nameLower = (providerName || '').toLowerCase()
  if (!idLower && !nameLower) return false
  return PIRATAS_DEFAULT_STORE_SOURCES.some(
    (source) => idLower.includes(source) || nameLower.includes(source)
  )
}
