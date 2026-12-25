import type { Runner } from 'common/types'
import type { AccountProvider } from 'common/types/connectedAccounts'
import { libraryManagerMap } from '.'
import { isOnline } from 'backend/online_monitor'
import { logError, logInfo, LogPrefix } from 'backend/logger'
import { LegendaryUser } from './legendary/user'
import { GOGUser } from './gog/user'
import { NileUser } from './nile/user'
import { ZoomUser } from './zoom/user'
import { SteamUser } from './steam/user'
import { libraryStore as legendaryLibraryStore } from './legendary/electronStores'
import { libraryStore as gogLibraryStore } from './gog/electronStores'
import { libraryStore as nileLibraryStore } from './nile/electronStores'
import { libraryStore as zoomLibraryStore } from './zoom/electronStores'
import { libraryStore as steamLibraryStore } from './steam/electronStores'
import {
  accountNeedsCheck,
  getAccountStatuses,
  syncAccount
} from './connectedAccounts/service'
import { takeStoreVisitCheck } from './storeVisitLimit'

type StoreRunner = Exclude<Runner, 'sideload'>

const libraryStores = {
  legendary: legendaryLibraryStore,
  gog: gogLibraryStore,
  nile: nileLibraryStore,
  zoom: zoomLibraryStore,
  steam: steamLibraryStore
} satisfies Record<StoreRunner, unknown>

const loggedIn: Record<StoreRunner, () => boolean | Promise<boolean>> = {
  legendary: () => LegendaryUser.isLoggedIn(),
  gog: () => GOGUser.isLoggedIn(),
  nile: () => NileUser.isLoggedIn(),
  zoom: () => ZoomUser.isLoggedIn(),
  steam: () => SteamUser.isLoggedIn()
}

const tails = new Map<Runner, Promise<unknown>>()
const waitingRefresh = new Map<Runner, Promise<void>>()

/**
 * Runs one operation at a time per store. Two CLI processes working on the same
 * store folder can delete each other's files (e.g. `legendary cleanup` during
 * `legendary list`, which made games disappear from the library).
 */
export function runExclusive<T>(
  runner: Runner,
  operation: () => Promise<T>
): Promise<T> {
  const previous = tails.get(runner) ?? Promise.resolve()
  const result = previous.catch(() => undefined).then(operation)
  tails.set(runner, result)
  const release = () => {
    if (tails.get(runner) === result) tails.delete(runner)
  }
  result.then(release, release)
  return result
}

/**
 * Refreshes a store's library. Requests made while another one is still waiting
 * for its turn share it; one that already started is never reused, because it
 * may have read the account before the change that motivated this request.
 */
export function refreshRunner(runner: Runner): Promise<void> {
  const waiting = waitingRefresh.get(runner)
  if (waiting) return waiting
  const refresh = runExclusive(runner, async () => {
    waitingRefresh.delete(runner)
    await libraryManagerMap[runner].refresh()
  })
  waitingRefresh.set(runner, refresh)
  return refresh
}

/**
 * Asks a store whether the account has new games. The library file is only
 * written when something changed, so its signature tells if the UI must reload.
 *
 * @returns Whether the saved library changed
 */
export async function checkStoreForNewGames(
  runner: StoreRunner
): Promise<boolean> {
  if (!isOnline() || !(await loggedIn[runner]())) return false
  if (!takeStoreVisitCheck()) return false
  if (
    runner === 'legendary' &&
    !(await libraryManagerMap.legendary.accountHasNewGames())
  )
    return false
  const store = libraryStores[runner]
  const before = store.fileSignature()
  try {
    await refreshRunner(runner)
  } catch (error) {
    logError(
      [`Failed to check ${runner} for new games:`, error],
      LogPrefix.Backend
    )
  }
  const changed = store.fileSignature() !== before
  if (changed) logInfo(`Library changed in ${runner}`, LogPrefix.Backend)
  return changed
}

/**
 * Same check for an account connected through its own service (Battle.net,
 * Ubisoft, EA, Xbox). `syncAccount` tells the UI by itself when games change.
 */
export async function checkAccountForNewGames(
  provider: AccountProvider
): Promise<void> {
  if (!isOnline()) return
  const status = getAccountStatuses().find((s) => s.provider === provider)
  if (status && accountNeedsCheck(status) && takeStoreVisitCheck())
    await syncAccount(provider)
}
