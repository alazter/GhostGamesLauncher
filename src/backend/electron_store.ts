import Store from 'electron-store'
import { statSync } from 'graceful-fs'

import {
  StoreStructure,
  TypeCheckedStore,
  UnknownGuard,
  ValidStoreName
} from 'common/types/electron_store'
import { Get } from 'type-fest'

const safeDeserialize = (text: string) => {
  if (typeof text !== 'string') return {}
  const clean = text.replace(/^\uFEFF/, '').trim()
  if (!clean) return {}
  try {
    return JSON.parse(clean)
  } catch {
    const firstBrace = clean.indexOf('{')
    const firstBracket = clean.indexOf('[')
    const startIdx =
      firstBrace !== -1 && firstBracket !== -1
        ? Math.min(firstBrace, firstBracket)
        : firstBrace !== -1
          ? firstBrace
          : firstBracket

    const lastBrace = clean.lastIndexOf('}')
    const lastBracket = clean.lastIndexOf(']')
    const endIdx = Math.max(lastBrace, lastBracket)

    if (startIdx !== -1 && endIdx > startIdx) {
      try {
        const sliced = clean.slice(startIdx, endIdx + 1)
        return JSON.parse(sliced)
      } catch {}
    }
    return {}
  }
}

const MISSING = Symbol('missing')

/** Cópia do valor lido, para quem altera o retorno não mexer no cache. */
const detach = <T>(value: T): T =>
  value !== null && typeof value === 'object' ? structuredClone(value) : value

export class TypeCheckedStoreBackend<
  Name extends ValidStoreName
> implements TypeCheckedStore<Name> {
  private store: Store
  /**
   * O electron-store (conf) relê e decodifica o arquivo inteiro a cada get/has.
   * Com o config.json de vários MB isso custava 10–20 ms por leitura e centenas
   * de ms na abertura. Guardamos o conteúdo decodificado enquanto o arquivo no
   * disco não muda (tamanho + datas): se outro processo (o renderer também
   * grava nesses arquivos) ou outra instância escrever, a assinatura muda e o
   * arquivo é relido, então o resultado é sempre o mesmo de antes.
   */
  private readCache?: { signature: string; data: Record<string, unknown> }
  private readonly cacheReads: boolean

  constructor(name: Name, options: Store.Options<StoreStructure[Name]>) {
    this.cacheReads = options.accessPropertiesByDotNotation !== false
    const safeOptions: Store.Options<StoreStructure[Name]> = {
      clearInvalidConfig: true,
      ...options,
      deserialize: (options.deserialize as any) || safeDeserialize
    }
    try {
      // @ts-expect-error This looks like a bug in electron-store's type definitions
      this.store = new Store(safeOptions)
    } catch {
      // @ts-expect-error This looks like a bug in electron-store's type definitions
      this.store = new Store({ ...safeOptions, clearInvalidConfig: true })
    }
  }

  /** Identifica a versão atual do arquivo; undefined se ele não existe. */
  public fileSignature(): string | undefined {
    try {
      const stats = statSync(this.store.path)
      return `${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`
    } catch {
      return undefined
    }
  }

  /** Conteúdo atual do arquivo, decodificado uma vez por versão do arquivo. */
  private snapshot(): Record<string, unknown> {
    const signature = this.fileSignature()
    if (signature && this.readCache?.signature === signature) {
      return this.readCache.data
    }
    const data = this.store.store
    this.readCache = signature ? { signature, data } : undefined
    return data
  }

  /** Mesmo caminho com pontos ("a.b.c") que o conf usa, via o próprio conf. */
  private lookup(key: string): unknown {
    const data = this.snapshot()
    const confGet = (
      this.store as unknown as {
        _get: (this: { store: unknown }, k: string, d: unknown) => unknown
      }
    )._get
    return confGet.call({ store: data }, key, MISSING)
  }

  private invalidate() {
    this.readCache = undefined
  }

  public has(key: string) {
    if (!this.cacheReads) return this.store.has(key)
    return this.lookup(key) !== MISSING
  }

  public get<KeyType extends string>(
    key: KeyType,
    defaultValue: NonNullable<UnknownGuard<Get<StoreStructure[Name], KeyType>>>
  ) {
    if (!this.cacheReads) {
      return this.store.get(key, defaultValue) as NonNullable<
        UnknownGuard<Get<StoreStructure[Name], KeyType>>
      >
    }
    const value = this.lookup(key)
    return (value === MISSING ? defaultValue : detach(value)) as NonNullable<
      UnknownGuard<Get<StoreStructure[Name], KeyType>>
    >
  }

  public get_nodefault<KeyType extends string>(key: KeyType) {
    if (!this.cacheReads) {
      return this.store.get(key) as UnknownGuard<
        Get<StoreStructure[Name], KeyType> | undefined
      >
    }
    const value = this.lookup(key)
    return (value === MISSING ? undefined : detach(value)) as UnknownGuard<
      Get<StoreStructure[Name], KeyType> | undefined
    >
  }

  public set<KeyType extends string>(
    key: KeyType,
    value: UnknownGuard<Get<StoreStructure[Name], KeyType>>
  ) {
    if (
      typeof key === 'string' &&
      (typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean') &&
      this.get_nodefault(key) === value
    ) {
      return
    }
    this.invalidate()
    this.store.set(key, value)
    this.invalidate()
  }

  public delete<KeyType extends string>(key: KeyType) {
    if (!this.has(key)) return
    this.invalidate()
    this.store.delete(key)
    this.invalidate()
  }

  public clear() {
    this.invalidate()
    this.store.clear()
    this.invalidate()
  }

  public get raw_store() {
    return this.store.store as StoreStructure[Name]
  }
}
