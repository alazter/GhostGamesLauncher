import { createHash } from 'crypto'
import { statSync } from 'graceful-fs'
import Store from 'electron-store'

const digest = (value: unknown) =>
  createHash('sha1')
    .update(JSON.stringify(value) ?? '')
    .digest('hex')

export default class CacheStore<ValueType, KeyType extends string = string> {
  private readonly store: Store
  private in_memory_store: Map<string, ValueType>
  private using_in_memory: boolean
  private current_store: Store | Map<string, ValueType>
  private readonly lifespan: number | null
  private invalidateCheck: (data: ValueType) => boolean
  /** Whether the in-memory copy differs from the file on disk */
  private dirty = false
  /** Content hash of the entries last seen on disk, per file version */
  private readonly known = new Map<string, { file: string; hash: string }>()

  /**
   * Creates a new cache store
   * @param filename
   * @param max_value_lifespan How long an individual entry in the store will
   *                           be cached (in minutes)
   */
  constructor(
    filename: string,
    max_value_lifespan: number | null = 60 * 6,
    options?: { invalidateCheck?: (data: ValueType) => boolean }
  ) {
    this.store = new Store({
      cwd: 'store_cache',
      name: filename,
      clearInvalidConfig: true,
      deserialize: (text: string) => {
        try {
          return JSON.parse(text.replace(/^\uFEFF/, '').trim())
        } catch {
          return {}
        }
      }
    })
    this.in_memory_store = new Map<string, ValueType>()
    this.using_in_memory = false
    this.current_store = this.store
    this.lifespan = max_value_lifespan
    if (options && options.invalidateCheck) {
      this.invalidateCheck = options.invalidateCheck
    } else {
      this.invalidateCheck = () => true
    }
  }

  /**
   * Allows to switch over to use in memory store (useful for many read and writes)
   * IMPORTANT! after operations run commit() to update file on drive
   */
  public use_in_memory() {
    // Mirror store to memory map
    this.using_in_memory = true
    this.dirty = false
    this.in_memory_store = new Map(this.store) as Map<string, ValueType>
    this.current_store = this.in_memory_store
  }

  public get(key: KeyType): ValueType | undefined
  public get(key: KeyType, fallback: ValueType): ValueType
  public get(key: KeyType, fallback?: ValueType) {
    if (!this.current_store.has(key)) {
      return fallback
    }

    if (this.lifespan) {
      const lastUpdateTimestamp = this.current_store.get(
        `__timestamp.${key}`
      ) as string | undefined
      if (!lastUpdateTimestamp) {
        return fallback
      }

      const updateDate = new Date(lastUpdateTimestamp)
      const msSinceUpdate = Date.now() - updateDate.getTime()
      const minutesSinceUpdate = msSinceUpdate / 1000 / 60
      if (
        minutesSinceUpdate > this.lifespan &&
        this.invalidateCheck(this.current_store.get(key) as ValueType)
      ) {
        this.delete(key)
        return fallback
      }
    }

    return this.current_store.get(key) as ValueType
  }

  public set(key: KeyType, value: ValueType) {
    if (this.using_in_memory) {
      this.dirty = true
      this.in_memory_store.set(key, value)
      this.in_memory_store.set(`__timestamp.${key}`, Date() as ValueType)
    } else {
      this.store.set({
        [key]: value,
        [`__timestamp.${key}`]: Date()
      })
    }
  }

  /** Identifies the current version of the file; undefined if there is none */
  public fileSignature(): string | undefined {
    try {
      const { size, mtimeMs, ctimeMs } = statSync(this.store.path)
      return `${size}:${mtimeMs}:${ctimeMs}`
    } catch {
      return undefined
    }
  }

  /**
   * Like `set`, but leaves the file alone when it already holds this value.
   * Library files have several MB and rarely change between refreshes.
   *
   * @returns Whether the value was written
   */
  public setIfChanged(key: KeyType, value: ValueType): boolean {
    // Entries that expire need their timestamp renewed
    if (this.using_in_memory || this.lifespan) {
      this.set(key, value)
      return true
    }
    const hash = digest(value)
    const file = this.fileSignature()
    const known = this.known.get(key)
    const storedHash =
      file && known?.file === file
        ? known.hash
        : this.store.has(key)
          ? digest(this.store.get(key))
          : undefined
    const changed = storedHash !== hash
    if (changed) this.set(key, value)
    const written = changed ? this.fileSignature() : file
    if (written) this.known.set(key, { file: written, hash })
    return changed
  }

  public delete(key: KeyType) {
    this.dirty = true
    this.current_store.delete(key)
    this.current_store.delete(`__timestamp.${key}`)
  }

  public clear = () => {
    this.dirty = true
    this.current_store.clear()
  }

  public has(key: string) {
    return this.current_store.has(key)
  }

  public commit() {
    if (this.using_in_memory) {
      if (this.dirty) {
        this.store.store = Object.fromEntries(this.in_memory_store)
      }
      this.using_in_memory = false
      this.current_store = this.store
    }
  }
}
