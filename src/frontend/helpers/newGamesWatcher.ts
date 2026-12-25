import type { Runner } from 'common/types'
import type { AccountProvider } from 'common/types/connectedAccounts'

type StoreRunner = Exclude<Runner, 'sideload'>

const STORE_CLOSED_EVENT = 'ghostStoreClosed'
/** Nobody buys a game in less than this; just passing by costs nothing */
const MIN_VISIT_MS = 10 * 1000

const storeHosts: Record<string, StoreRunner> = {
  'epicgames.com': 'legendary',
  'gog.com': 'gog',
  'amazon.com': 'nile',
  'zoom-platform.com': 'zoom',
  'steampowered.com': 'steam',
  'steamcommunity.com': 'steam'
}

const accountHosts: Record<string, AccountProvider> = {
  'battle.net': 'battlenet',
  'blizzard.com': 'battlenet',
  'ubisoft.com': 'ubisoft',
  'ubi.com': 'ubisoft',
  'ea.com': 'ea',
  'xbox.com': 'xbox'
}

function matchHost<T>(url: string, hosts: Record<string, T>): T | undefined {
  try {
    const { hostname } = new URL(url)
    return Object.entries(hosts).find(
      ([host]) => hostname === host || hostname.endsWith(`.${host}`)
    )?.[1]
  } catch {
    return undefined
  }
}

interface StoreVisit {
  url: string
  openedAt: number
}

/** Tells the watcher that the user left a store page opened inside Ghost. */
export function notifyStoreClosed(visit: StoreVisit) {
  if (Date.now() - visit.openedAt < MIN_VISIT_MS) return
  window.dispatchEvent(
    new CustomEvent(STORE_CLOSED_EVENT, { detail: visit.url })
  )
}

/**
 * Looks for a game claimed or bought in a store page opened inside Ghost, once,
 * when that page is closed, and only in that store. There is no timer and no
 * check when the window regains focus: nothing runs in the
 * background. Games added elsewhere show up when Ghost opens or on refresh.
 *
 * @returns A function that stops watching
 */
export function watchForNewGames(
  onStoreChanged: (runner: StoreRunner) => Promise<void>
): () => void {
  const check = async (url: string) => {
    try {
      const runner = matchHost(url, storeHosts)
      if (runner) {
        if (await window.api.checkStoreForNewGames(runner))
          await onStoreChanged(runner)
        return
      }
      const provider = matchHost(url, accountHosts)
      if (provider) await window.api.checkAccountForNewGames(provider)
    } catch (error) {
      window.api.logError(`New games check failed: ${String(error)}`)
    }
  }
  const onStoreClosed = (event: Event) =>
    void check((event as CustomEvent<string>).detail)

  window.addEventListener(STORE_CLOSED_EVENT, onStoreClosed)
  return () => window.removeEventListener(STORE_CLOSED_EVENT, onStoreClosed)
}
