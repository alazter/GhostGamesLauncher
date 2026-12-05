import {
  LEGACY_RELEASE_TRACKING_KEYS,
  RELEASE_TRACKING_KEY,
  RELEASE_TRACKING_RECOVERY_KEY,
  restoreReleaseTrackingBackup
} from 'frontend/helpers/releaseTracking'

const isBackupKey = (key: string) =>
  key.startsWith('heroic_') ||
  [
    RELEASE_TRACKING_KEY,
    RELEASE_TRACKING_RECOVERY_KEY,
    ...LEGACY_RELEASE_TRACKING_KEYS,
    'ghost_releases_region',
    'ghost_releases_lang',
    'ghost_releases_view',
    'ghost_releases_preferences_v1',
    'ghost_alazterflix_card_preferences',
    'ghost_alazterflix_favorites',
    'ghost_alazterflix_cover_size',
    'ghost_alazterflix_cover_sizes',
    'ghost_stremio_library_v1',
    'ghost_alazterflix_sub_settings',
    'ghost_alazterflix_season_drawer_layout',
    'ghost_stremio_preferred_player',
    'alazterflix_tv_mode',
    'alazterflix_player_volume',
    'ghost_alazterflix_tv_playlists',
    'ghost_alazterflix_tv_epg_sources',
    'ghost_alazterflix_tv_favorites',
    'ghost_alazterflix_tv_epg_assignments',
    'current_custom_categories',
    'sidebar_collapsed',
    'hide_changelogs',
    'last_changelog',
    'updates'
  ].includes(key)

export function collectLocalStorageBackup(): Record<string, string> {
  const data: Record<string, string> = {}
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (!key || !isBackupKey(key)) continue
    const value = localStorage.getItem(key)
    if (value !== null) data[key] = value
  }
  return data
}

let pending: Promise<void> = Promise.resolve()
let debounceTimer: ReturnType<typeof setTimeout> | null = null
type Waiter = { resolve: () => void; reject: (error: unknown) => void }
let waiters: Waiter[] = []

const SYNC_DEBOUNCE_MS = 1500

/** Writes the current snapshot and settles every caller that was waiting for it. */
function flushToBackend(): Promise<void> {
  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
  const settled = waiters
  waiters = []
  const dataToSend = collectLocalStorageBackup()
  pending = pending
    .catch(() => undefined)
    .then(() => window.api.syncLocalStorageBackup(dataToSend))
  pending.then(
    () => settled.forEach((waiter) => waiter.resolve()),
    (error) => settled.forEach((waiter) => waiter.reject(error))
  )
  return pending
}

/**
 * Resolve only after the main process confirms the snapshot was written.
 * Calls are debounced to avoid I/O storms; every caller of a coalesced batch
 * is settled when that batch is written (or rejected if the write fails).
 */
export function syncLocalStorageToBackend(immediate = false): Promise<void> {
  if (immediate) return flushToBackend()

  return new Promise<void>((resolve, reject) => {
    waiters.push({ resolve, reject })
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      void flushToBackend().catch(() => undefined)
    }, SYNC_DEBOUNCE_MS)
  })
}

export async function restoreLocalStorageBackup(
  data: Record<string, string>
): Promise<void> {
  restoreReleaseTrackingBackup(data)
  for (const [key, value] of Object.entries(data)) {
    if (
      typeof value !== 'string' ||
      key === RELEASE_TRACKING_KEY ||
      LEGACY_RELEASE_TRACKING_KEYS.some((legacy) => legacy === key)
    )
      continue
    if (key === RELEASE_TRACKING_RECOVERY_KEY) {
      const previous = localStorage.getItem(key)
      if (previous !== value)
        localStorage.setItem(key, previous ? `${previous}\n${value}` : value)
    } else if (isBackupKey(key)) localStorage.setItem(key, value)
  }
  await syncLocalStorageToBackend(true)
  window.dispatchEvent(new Event('heroicSettingsChanged'))
  window.dispatchEvent(new Event('customBgChanged'))
  window.dispatchEvent(new Event('ghostReleaseTrackingChanged'))
}
