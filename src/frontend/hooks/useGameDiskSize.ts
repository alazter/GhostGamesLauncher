import { useEffect, useMemo, useState } from 'react'
import { GameInfo } from 'common/types'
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
 */
export default function useGameDiskSize(
  game: GameInfo,
  displayTitle?: string
): { text: string; measuring: boolean } {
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

  const [bytes, setBytes] = useState<number | null>(null)
  const [measuring, setMeasuring] = useState(false)

  useEffect(() => {
    let cancelled = false
    setBytes(null)
    if (!rootDir || !window.api?.getGameFolderSize) {
      setMeasuring(false)
      return
    }
    setMeasuring(true)
    window.api
      .getGameFolderSize(rootDir)
      .then((b) => {
        if (!cancelled) setBytes(b > 0 ? b : null)
      })
      .catch(() => {
        if (!cancelled) setBytes(null)
      })
      .finally(() => {
        if (!cancelled) setMeasuring(false)
      })
    return () => {
      cancelled = true
    }
  }, [rootDir])

  const text = useMemo(() => {
    if (!isInstalled) return ''
    if (bytes && bytes > 0) return formatBytesPT(bytes)
    const storeSize = String(game.install?.install_size || '').trim()
    if (storeSize && !/^0(\s|$|[.,]0*\s)/.test(storeSize)) return storeSize
    return ''
  }, [isInstalled, bytes, game.install?.install_size])

  return { text, measuring }
}
