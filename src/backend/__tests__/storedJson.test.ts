import {
  readCustomStores,
  readGameAssignments,
  readStoredJson
} from 'frontend/helpers/storedJson'

const values = new Map<string, string>()

beforeEach(() => {
  values.clear()
  Object.assign(globalThis, {
    localStorage: { getItem: (key: string) => values.get(key) ?? null }
  })
})

test('parses the stored text only once while it does not change', () => {
  values.set('heroic_custom_stores', '[{"id":"steam","name":"Steam"}]')
  const parse = jest.spyOn(JSON, 'parse')
  const first = readCustomStores()
  expect(readCustomStores()).toBe(first)
  expect(parse).toHaveBeenCalledTimes(1)
  parse.mockRestore()

  values.set('heroic_custom_stores', '[{"id":"gog","name":"GOG"}]')
  expect(readCustomStores()).toEqual([{ id: 'gog', name: 'GOG' }])
})

test('uses the fallback for missing keys and forgets removed values', () => {
  expect(readGameAssignments()).toEqual({})
  values.set('heroic_game_assignments', '{"a":"steam"}')
  expect(readGameAssignments()).toEqual({ a: 'steam' })
  values.delete('heroic_game_assignments')
  expect(readGameAssignments()).toEqual({})
})

test('throws on corrupted text, like JSON.parse', () => {
  values.set('broken', '{')
  expect(() => readStoredJson('broken', null)).toThrow(SyntaxError)
})
