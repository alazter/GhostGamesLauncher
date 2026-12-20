import { useEffect, useState } from 'react'
import { CustomStore } from 'frontend/types'
import {
  findPiratasStoreId,
  getAvailableCustomStores,
  getDefaultDownloadStoreId
} from 'frontend/helpers/autoStoreAssignments'
import { syncLocalStorageToBackend } from 'frontend/utils/localStorageBackup'

/**
 * Origem (loja/fonte) atribuída a um jogo da Biblioteca. É a mesma
 * atribuição usada pelo ícone do painel esquerdo (StoreLogos), pelos
 * filtros de loja e pela Edição em Massa: `heroic_game_assignments`.
 */
const ASSIGNMENTS_KEY = 'heroic_game_assignments'

function readAssignments(): Record<string, string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(ASSIGNMENTS_KEY) || '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function getGameStoreAssignment(appName: string): string {
  if (!appName) return ''
  return readAssignments()[appName] || ''
}

/** Grava (ou remove, com storeId vazio) a origem do jogo e avisa a interface. */
export function setGameStoreAssignment(appName: string, storeId: string) {
  if (!appName) return
  const assignments = readAssignments()
  if (storeId) {
    assignments[appName] = storeId
  } else {
    delete assignments[appName]
  }
  localStorage.setItem(ASSIGNMENTS_KEY, JSON.stringify(assignments))
  window.dispatchEvent(new Event('gameAssignmentsChanged'))
  window.dispatchEvent(new StorageEvent('storage', { key: ASSIGNMENTS_KEY }))
  void syncLocalStorageToBackend().catch((error) =>
    console.error('Erro ao salvar a origem do jogo:', error)
  )
}

export function getOriginStores(): CustomStore[] {
  return getAvailableCustomStores().map((s) => ({
    id: s.id,
    name: s.name,
    icon: s.icon ?? null
  }))
}

/** A loja atribuída é a página padrão de downloads / Piratas? */
export function isPiratasLikeStore(storeId: string): boolean {
  if (!storeId) return false
  const idLower = storeId.toLowerCase()
  const store = getOriginStores().find((s) => s.id === storeId)
  const nameLower = (store?.name || '').toLowerCase()
  return (
    idLower === 'piratas' ||
    idLower.includes('pirata') ||
    nameLower.includes('pirata') ||
    idLower === getDefaultDownloadStoreId().toLowerCase() ||
    idLower === findPiratasStoreId().toLowerCase()
  )
}

/** Acompanha a origem atribuída ao jogo, atualizando quando ela muda. */
export function useGameStoreAssignment(appName: string) {
  const [storeId, setStoreId] = useState(() => getGameStoreAssignment(appName))
  const [stores, setStores] = useState<CustomStore[]>(() => getOriginStores())

  useEffect(() => {
    const refresh = () => {
      setStoreId(getGameStoreAssignment(appName))
      setStores(getOriginStores())
    }
    refresh()
    const onStorage = (e: Event) => {
      const key = (e as StorageEvent).key
      if (!key || key === ASSIGNMENTS_KEY || key === 'heroic_custom_stores') {
        refresh()
      }
    }
    window.addEventListener('gameAssignmentsChanged', refresh)
    window.addEventListener('customStoresChanged', refresh)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('gameAssignmentsChanged', refresh)
      window.removeEventListener('customStoresChanged', refresh)
      window.removeEventListener('storage', onStorage)
    }
  }, [appName])

  const store = storeId ? stores.find((s) => s.id === storeId) : undefined
  return { storeId, store, stores }
}
