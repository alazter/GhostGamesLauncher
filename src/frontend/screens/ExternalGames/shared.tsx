import { useCallback, useEffect, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faStore } from '@fortawesome/free-solid-svg-icons'
import type { ExternalGamesState } from 'common/types/plugins'

export function SourceBadge({ name, icon }: { name: string; icon?: string }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [icon])
  return (
    <span className="externalSourceBadge" title={name}>
      {icon?.startsWith('https://') && !failed ? (
        <img src={icon} alt="" onError={() => setFailed(true)} />
      ) : (
        <FontAwesomeIcon icon={faStore} />
      )}
      {name}
    </span>
  )
}

let cachedExternalGamesState: ExternalGamesState = {
  jobs: [],
  installations: [],
  backups: []
}

const stateSubscribers = new Set<(s: ExternalGamesState) => void>()

// Desempenho: o backend manda o estado inteiro a cada progresso. Itens que não mudaram reaproveitam o
// objeto anterior (cards memorizados não redesenham) e, se nada mudou, ninguém é avisado.
const itemKeys = new WeakMap<object, string>()
const keyOf = (item: object): string => {
  let key = itemKeys.get(item)
  if (key === undefined) {
    key = JSON.stringify(item)
    itemKeys.set(item, key)
  }
  return key
}
function shareList<T extends object>(previous: T[], next: T[]): T[] {
  if (!Array.isArray(previous) || !Array.isArray(next)) return next
  const byKey = new Map<string, T>()
  for (const item of previous) if (item) byKey.set(keyOf(item), item)
  let same = previous.length === next.length
  const shared = next.map((item, index) => {
    if (!item) return item
    const old = byKey.get(keyOf(item))
    if (old) {
      if (previous[index] !== old) same = false
      return old
    }
    same = false
    return item
  })
  return same ? previous : shared
}
function shareState(
  previous: ExternalGamesState,
  next: ExternalGamesState
): ExternalGamesState {
  const jobs = shareList(previous.jobs, next.jobs)
  const installations = shareList(previous.installations, next.installations)
  const backups = shareList(previous.backups, next.backups)
  if (
    jobs === previous.jobs &&
    installations === previous.installations &&
    backups === previous.backups &&
    next.lastUpdateCheckTime === previous.lastUpdateCheckTime
  )
    return previous
  return { ...next, jobs, installations, backups }
}

function broadcastState(incoming: ExternalGamesState) {
  const next = shareState(cachedExternalGamesState, incoming)
  if (next === cachedExternalGamesState) return
  cachedExternalGamesState = next
  stateSubscribers.forEach((subscriber) => {
    try {
      subscriber(next)
    } catch {}
  })
}

// Prefetch on module load if window.api is ready
if (typeof window !== 'undefined' && window.api?.externalGamesState) {
  window.api
    .externalGamesState()
    .then((s) => {
      if (s) broadcastState(s)
    })
    .catch(() => {})

  window.api.onExternalGamesUpdated((_event, next) => {
    if (next) broadcastState(next)
  })
}

export function useExternalGames() {
  const [state, setState] = useState<ExternalGamesState>(
    () => cachedExternalGamesState
  )
  const [error, setError] = useState('')

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await window.api.externalGamesState()
      if (next) {
        broadcastState(next)
        setError('')
      }
    } catch {
      setError('Não foi possível carregar os jogos externos.')
    }
  }, [])

  useEffect(() => {
    let mounted = true
    const handleUpdate = (next: ExternalGamesState) => {
      if (mounted) {
        setState(next)
        setError('')
      }
    }
    stateSubscribers.add(handleUpdate)

    // Initial refresh if cache is empty or incomplete
    if (!cachedExternalGamesState.installations.length) {
      void refresh()
    }

    const removeLibrary = window.api.handleRefreshLibrary(() => {
      void refresh()
    })
    const onFocus = () => {
      void refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      mounted = false
      stateSubscribers.delete(handleUpdate)
      if (typeof removeLibrary === 'function') removeLibrary()
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh])
  return { state, error, refresh }
}

export function bytes(value: number) {
  if (!value) return '0 MB'
  return value >= 1024 ** 3
    ? `${(value / 1024 ** 3).toFixed(1)} GB`
    : `${(value / 1024 ** 2).toFixed(1)} MB`
}
