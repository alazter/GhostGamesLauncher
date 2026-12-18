import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GameInfo } from 'common/types'
import {
  GAME_DISK_SIZE_CHANGING_STATUSES,
  gameDiskSizeKey,
  getCachedGameDiskSize,
  removeCachedGameDiskSize,
  setCachedGameDiskSize
} from 'frontend/helpers/gameDiskSizeCache'
import {
  collectCandidateInstallDirectories,
  resolveGameRootInstallDirectory,
  sanitizeInstallPathString
} from 'common/gameInstallDirectory'

function formatBytesPT(bytes: number): string {
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${gb.toFixed(1).replace('.', ',')} GB`
  const mb = bytes / 1024 ** 2
  if (mb >= 1) return `${Math.round(mb)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/**
 * Tamanho do jogo em disco. Mede a pasta real de instalação (funciona para
 * sideload/piratas, que não trazem install_size) e usa o install_size da loja
 * como fallback enquanto mede ou se a pasta não for encontrada.
 * Retorna '' quando o jogo não está instalado ou o tamanho é desconhecido.
 * O valor medido fica em cache (frontend/helpers/gameDiskSizeCache.ts) e
 * aparece na hora; a pasta só é varrida de novo quando o cache está
 * desatualizado, a pasta mudou, o jogo foi instalado/atualizado/movido ou o
 * usuário clicou no card para recalcular.
 */
export default function useGameDiskSize(
  game: GameInfo,
  displayTitle?: string
): { text: string; measuring: boolean; refresh: () => void } {
  const isInstalled = Boolean(game.is_installed)
  const title = displayTitle || game.title || game.app_name

  const rootDir = useMemo(() => {
    if (!isInstalled) return ''
    const candidates = collectCandidateInstallDirectories(
      [game.install?.install_path, game.folder_name],
      [game.install?.executable],
      title
    )
    return (
      candidates[0] ||
      resolveGameRootInstallDirectory(
        game.install?.install_path || game.folder_name || '',
        title
      ) ||
      sanitizeInstallPathString(game.install?.install_path || game.folder_name)
    )
  }, [
    isInstalled,
    title,
    game.install?.install_path,
    game.install?.executable,
    game.folder_name
  ])

  const cacheKey = gameDiskSizeKey(game.runner, game.app_name)
  const [bytes, setBytes] = useState<number | null>(null)
  const [measuring, setMeasuring] = useState(false)
  // Incrementado para forçar nova medição (clique no card ou fim de
  // instalação/atualização/movimentação deste jogo com o painel aberto).
  const [refreshTick, setRefreshTick] = useState(0)

  const refresh = useCallback(() => setRefreshTick((t) => t + 1), [])

  const changingRef = useRef(false)
  useEffect(() => {
    if (!window.api?.handleGameStatus) return
    return window.api.handleGameStatus((_e, status) => {
      if (status.appName !== game.app_name) return
      if (GAME_DISK_SIZE_CHANGING_STATUSES.includes(status.status)) {
        changingRef.current = true
      } else if (
        ['done', 'error'].includes(status.status) &&
        changingRef.current
      ) {
        // Só remede depois de algo que mexe nos arquivos (não ao fechar o jogo).
        changingRef.current = false
        refresh()
      }
    })
  }, [game.app_name, refresh])

  useEffect(() => {
    if (!isInstalled) removeCachedGameDiskSize(cacheKey)
  }, [isInstalled, cacheKey])

  useEffect(() => {
    let cancelled = false
    if (!rootDir || !window.api?.getGameFolderSize) {
      setBytes(null)
      setMeasuring(false)
      return
    }
    // Mostra o valor salvo na hora; só mede de novo se estiver desatualizado,
    // se a pasta mudou ou se o usuário pediu para recalcular.
    const cached = getCachedGameDiskSize(cacheKey, rootDir)
    setBytes(cached ? cached.bytes : null)
    if (cached && !cached.stale && refreshTick === 0) {
      setMeasuring(false)
      return
    }
    setMeasuring(true)
    window.api
      .getGameFolderSize(rootDir)
      .then((b) => {
        if (cancelled) return
        if (b > 0) {
          setCachedGameDiskSize(cacheKey, rootDir, b)
          setBytes(b)
        } else if (!cached) {
          setBytes(null)
        }
      })
      .catch(() => {
        if (!cancelled && !cached) setBytes(null)
      })
      .finally(() => {
        if (!cancelled) setMeasuring(false)
      })
    return () => {
      cancelled = true
    }
  }, [rootDir, cacheKey, refreshTick])

  const text = useMemo(() => {
    if (!isInstalled) return ''
    if (bytes && bytes > 0) return formatBytesPT(bytes)
    const storeSize = String(game.install?.install_size || '').trim()
    if (storeSize && !/^0(\s|$|[.,]0*\s)/.test(storeSize)) return storeSize
    return ''
  }, [isInstalled, bytes, game.install?.install_size])

  return { text, measuring, refresh }
}
