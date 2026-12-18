import type { RecompEntry } from 'common/types/recomp'
import { previewContent } from '../contentCheck'

const facts = (over = {}) => ({
  updateVersions: [],
  updateTitleIds: [],
  dlcs: [],
  addons: [],
  ...over
})

const entry = (over: Partial<RecompEntry> = {}) =>
  ({
    id: 'acnh',
    contentNeeds: [
      {
        kind: 'update',
        id: 'update',
        versions: ['2.0.0'],
        titleId: '01006F8002326800',
        optional: false
      },
      { kind: 'dlc', id: 'dlc', name: 'Happy Home Paradise', optional: true }
    ],
    contentFacts: facts({
      dlcs: [{ name: 'Happy Home Paradise', titleId: '01006F80023273E8' }]
    }),
    ...over
  }) as unknown as RecompEntry

describe('previewContent', () => {
  test('Switch: lista pelo nome o que falta na pasta de ROMs', () => {
    const items = previewContent(entry(), {
      switchBase: '01006f8002326000',
      updates: [],
      dlcs: []
    })
    expect(items.map((item) => [item.name, item.state])).toEqual([
      ['Atualização 2.0.0 [01006F8002326800]', 'missing'],
      ['DLC Happy Home Paradise [01006F80023273E8]', 'missing']
    ])
  })

  test('Switch: nada falta quando a atualização e a DLC estão na pasta', () => {
    const items = previewContent(entry(), {
      switchBase: '01006f8002326000',
      updates: ['x.nsp'],
      dlcs: [{ path: 'd.nsp', titleId: '01006f80023273e8' } as never]
    })
    expect(items).toEqual([])
  })

  test('outras plataformas: o que o recomp cita sai como não conferido', () => {
    const items = previewContent(
      entry({
        contentNeeds: [],
        contentFacts: facts({
          updateVersions: ['1.71'],
          addons: [
            { kind: 'textures', name: 'Pacote de texturas HD' },
            { kind: 'keys', name: 'Chaves do console' }
          ]
        })
      }),
      { updates: [], dlcs: [] }
    )
    expect(items.map((item) => [item.kind, item.name, item.state])).toEqual([
      ['update', 'Atualização 1.71', 'unchecked'],
      ['addon', 'Pacote de texturas HD', 'unchecked']
    ])
  })
})
