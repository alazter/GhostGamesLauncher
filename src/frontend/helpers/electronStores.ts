import { Get } from 'type-fest'

import {
  ValidStoreName,
  StoreOptions,
  StoreStructure,
  TypeCheckedStore,
  UnknownGuard
} from 'common/types/electron_store'
import { GameInfo } from 'common/types'

class TypeCheckedStoreFrontend<
  Name extends ValidStoreName
> implements TypeCheckedStore<Name> {
  private storeName: ValidStoreName

  constructor(name: Name, options: StoreOptions<StoreStructure[Name]>) {
    this.storeName = name
    // @ts-expect-error This looks like a bug in electron-store's type definitions
    window.api.storeNew(name, options)
  }

  public has(key: string) {
    return window.api.storeHas(this.storeName, key)
  }

  public get<KeyType extends string>(
    key: KeyType,
    defaultValue: NonNullable<UnknownGuard<Get<StoreStructure[Name], KeyType>>>
  ) {
    return window.api.storeGet(
      this.storeName,
      key,
      defaultValue
    ) as NonNullable<UnknownGuard<Get<StoreStructure[Name], KeyType>>>
  }

  public get_nodefault<KeyType extends string>(key: KeyType) {
    return window.api.storeGet(this.storeName, key) as UnknownGuard<
      Get<StoreStructure[Name], KeyType> | undefined
    >
  }

  public set<KeyType extends string>(
    key: KeyType,
    value: UnknownGuard<Get<StoreStructure[Name], KeyType>>
  ) {
    window.api.storeSet(this.storeName, key, value)
  }

  public delete<KeyType extends string>(key: KeyType) {
    window.api.storeDelete(this.storeName, key)
  }

  public clear() {
    throw new Error('Not implemented for TypeCheckedStoreFrontend')
  }
}

class CacheStore<ValueType, KeyType extends string = string> {
  private readonly storeName: string
  private readonly lifespan: number | null

  /**
   * Creates a new cache store
   * @param filename
   * @param max_value_lifespan How long an individual entry in the store will
   *                           be cached (in minutes)
   */
  constructor(filename: string, max_value_lifespan: number | null = 60 * 6) {
    this.storeName = filename
    window.api.storeNew(filename, {
      cwd: 'store_cache',
      name: filename,
      clearInvalidConfig: true
    })
    this.lifespan = max_value_lifespan
  }

  public get(key: KeyType): ValueType | undefined
  public get(key: KeyType, fallback: ValueType): ValueType
  public get(key: KeyType, fallback?: ValueType) {
    if (!this.lifespan) {
      const value = window.api.storeGet(this.storeName, key) as
        | ValueType
        | undefined
      return value === undefined ? fallback : value
    }

    if (!window.api.storeHas(this.storeName, key)) {
      return fallback
    }

    const lastUpdateTimestamp = window.api.storeGet(
      this.storeName,
      `__timestamp.${key}`
    ) as string | undefined
    if (!lastUpdateTimestamp) {
      return fallback
    }
    const updateDate = new Date(lastUpdateTimestamp)
    const msSinceUpdate = Date.now() - updateDate.getTime()
    const minutesSinceUpdate = msSinceUpdate / 1000 / 60
    if (this.lifespan && minutesSinceUpdate > this.lifespan) {
      window.api.storeDelete(this.storeName, key)
      window.api.storeDelete(this.storeName, `__timestamp.${key}`)
      return
    }

    return window.api.storeGet(this.storeName, key) as ValueType
  }

  public set(key: KeyType, value: ValueType) {
    window.api.storeSet(this.storeName, {
      [key]: value,
      [`__timestamp.${key}`]: Date()
    } as any)
  }
}

const configStore = new TypeCheckedStoreFrontend('configStore', {
  cwd: 'store',
  clearInvalidConfig: true
})

const libraryStore = new CacheStore<GameInfo[], 'library'>(
  'legendary_library',
  null
)

const wineDownloaderInfoStore = new TypeCheckedStoreFrontend(
  'wineDownloaderInfoStore',
  {
    cwd: 'store',
    name: 'wine-downloader-info',
    clearInvalidConfig: true
  }
)

const gogLibraryStore = new CacheStore<GameInfo[], 'games'>('gog_library', null)
const gogInstalledGamesStore = new TypeCheckedStoreFrontend(
  'gogInstalledGamesStore',
  {
    cwd: 'gog_store',
    name: 'installed',
    clearInvalidConfig: true
  }
)
const gogConfigStore = new TypeCheckedStoreFrontend('gogConfigStore', {
  cwd: 'gog_store',
  clearInvalidConfig: true
})

const zoomLibraryStore = new CacheStore<GameInfo[], 'games'>(
  'zoom_library',
  null
)
const zoomInstalledGamesStore = new TypeCheckedStoreFrontend(
  'zoomInstalledGamesStore',
  {
    cwd: 'zoom_store',
    name: 'installed',
    clearInvalidConfig: true
  }
)
const zoomConfigStore = new TypeCheckedStoreFrontend('zoomConfigStore', {
  cwd: 'zoom_store',
  clearInvalidConfig: true
})

// ts-prune-ignore-next
export const steamInstalledGamesStore = new TypeCheckedStoreFrontend(
  'steamInstalledGamesStore',
  {
    cwd: 'steam_store',
    name: 'installed',
    clearInvalidConfig: true
  }
)
const steamConfigStore = new TypeCheckedStoreFrontend('steamConfigStore', {
  cwd: 'steam_store',
  clearInvalidConfig: true
})
const steamLibraryStore = new CacheStore<GameInfo[], 'games'>(
  'steam_library',
  null
)

const nileLibraryStore = new CacheStore<GameInfo[], 'library'>(
  'nile_library',
  null
)
const nileConfigStore = new TypeCheckedStoreFrontend('nileConfigStore', {
  cwd: 'nile_store',
  clearInvalidConfig: true
})

const timestampStore = new TypeCheckedStoreFrontend('timestampStore', {
  cwd: 'store',
  name: 'timestamp',
  clearInvalidConfig: true
})

const sideloadLibrary = new TypeCheckedStoreFrontend('sideloadedStore', {
  cwd: 'sideload_apps',
  name: 'library',
  clearInvalidConfig: true,
  watch: true
})

const downloadManagerStore = new TypeCheckedStoreFrontend('downloadManager', {
  cwd: 'store',
  name: 'download-manager',
  clearInvalidConfig: true
})

const gameOverridesStore = new TypeCheckedStoreFrontend('gameOverridesStore', {
  cwd: 'store',
  name: 'game-overrides',
  clearInvalidConfig: true,
  watch: true
})

export {
  configStore,
  gogLibraryStore,
  gogInstalledGamesStore,
  gogConfigStore,
  libraryStore,
  timestampStore,
  sideloadLibrary,
  wineDownloaderInfoStore,
  downloadManagerStore,
  nileLibraryStore,
  nileConfigStore,
  zoomLibraryStore,
  zoomInstalledGamesStore,
  zoomConfigStore,
  steamLibraryStore,
  steamConfigStore,
  gameOverridesStore
}
