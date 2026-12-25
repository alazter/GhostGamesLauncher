import { readFileSync, writeFileSync } from 'graceful-fs'
import { join } from 'path'
import { appFolder } from 'backend/constants/paths'

export const MAX_CHECKS_PER_DAY = 5
export const MIN_INTERVAL_MS = 3 * 60 * 1000

interface VisitChecks {
  day: string
  count: number
  last: number
}

// A file of its own (~60 bytes): the global config has several MB
const filePath = join(appFolder, 'store-visit-checks.json')
let current: VisitChecks | undefined

function read(): VisitChecks {
  if (current) return current
  try {
    const saved = JSON.parse(readFileSync(filePath, 'utf-8')) as VisitChecks
    if (Number.isFinite(saved.count) && Number.isFinite(saved.last))
      return saved
  } catch {
    // First use, or unreadable file: start counting again
  }
  return { day: '', count: 0, last: 0 }
}

/**
 * Limits the search made when the user leaves a store page: all stores together
 * get 5 per day (local time, kept across restarts), at least 3 minutes apart.
 * Opening Ghost and refreshing the library by hand do not count.
 *
 * @returns Whether the search may run now; if so, it is already counted
 */
export function takeStoreVisitCheck(): boolean {
  const now = Date.now()
  const day = new Date(now).toDateString()
  const { day: savedDay, count: savedCount, last } = read()
  const count = savedDay === day ? savedCount : 0
  // A `last` in the future means the clock was changed
  const tooSoon = now >= last && now - last < MIN_INTERVAL_MS
  if (count >= MAX_CHECKS_PER_DAY || tooSoon) return false

  current = { day, count: count + 1, last: now }
  try {
    writeFileSync(filePath, JSON.stringify(current))
  } catch {
    // The limit still holds in memory until Ghost closes
  }
  return true
}
