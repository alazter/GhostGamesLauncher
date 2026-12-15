import { TypeCheckedStoreBackend } from '../electron_store'
import fs from 'fs'
import path from 'path'
import os from 'os'

// O cache de leitura do TypeCheckedStoreBackend só pode deixar as leituras
// mais rápidas: o que get/has devolvem tem de ser igual ao que o conf devolvia
// relendo o arquivo a cada chamada.
describe('TypeCheckedStoreBackend read cache', () => {
  const tempDir = path.join(os.tmpdir(), `ghost-store-cache-${Date.now()}`)
  let counter = 0
  const makeStore = (content?: object) => {
    const name = `cache_store_${counter++}`
    if (content) {
      fs.writeFileSync(
        path.join(tempDir, `${name}.json`),
        JSON.stringify(content),
        'utf8'
      )
    }
    const store = new TypeCheckedStoreBackend('testStore' as any, {
      cwd: tempDir,
      name
    })
    return { store: store as any, file: path.join(tempDir, `${name}.json`) }
  }

  beforeAll(() => fs.mkdirSync(tempDir, { recursive: true }))
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  test('reads nested keys with dot notation and defaults like conf', () => {
    const { store } = makeStore({ a: { b: { c: 3 } }, zero: 0, nil: null })
    expect(store.get('a.b.c', 1)).toBe(3)
    expect(store.get('a.b.missing', 'fallback')).toBe('fallback')
    expect(store.get('zero', 5)).toBe(0)
    expect(store.get('nil', 'x')).toBeNull()
    expect(store.get_nodefault('nope')).toBeUndefined()
    expect(store.has('a.b')).toBe(true)
    expect(store.has('a.x')).toBe(false)
  })

  test('mutating a returned value does not change later reads', () => {
    const { store } = makeStore({ list: [1, 2], obj: { k: 'v' } })
    const list = store.get('list', [])
    list.push(3)
    store.get('obj', {}).k = 'changed'
    expect(store.get('list', [])).toEqual([1, 2])
    expect(store.get('obj', {})).toEqual({ k: 'v' })
  })

  test('returns the given default object itself when the key is missing', () => {
    const { store } = makeStore({})
    const fallback = { a: 1 }
    expect(store.get('missing', fallback)).toBe(fallback)
  })

  test('sees its own writes and deletes immediately', () => {
    const { store } = makeStore({ value: 1 })
    expect(store.get('value', 0)).toBe(1)
    store.set('value', 2)
    expect(store.get('value', 0)).toBe(2)
    store.set('nested.key', 'x')
    expect(store.get('nested', {})).toEqual({ key: 'x' })
    store.delete('value')
    expect(store.has('value')).toBe(false)
    store.clear()
    expect(store.get_nodefault('nested')).toBeUndefined()
  })

  test('rereads the file when another writer changes it', () => {
    const { store, file } = makeStore({ value: 'first' })
    expect(store.get('value', '')).toBe('first')
    // Outro processo (ex.: o renderer) grava o mesmo arquivo.
    fs.writeFileSync(file, JSON.stringify({ value: 'second, longer' }), 'utf8')
    expect(store.get('value', '')).toBe('second, longer')
    fs.rmSync(file)
    expect(store.get('value', 'gone')).toBe('gone')
  })

  test('a second instance on the same file sees the first one writes', () => {
    const { store: first } = makeStore({ shared: 1 })
    const second = new TypeCheckedStoreBackend('testStore' as any, {
      cwd: tempDir,
      name: `cache_store_${counter - 1}`
    }) as any
    expect(second.get('shared', 0)).toBe(1)
    first.set('shared', 22)
    expect(second.get('shared', 0)).toBe(22)
  })
})
