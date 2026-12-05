import { cleanGameSuggestions, displayGameTitle } from 'common/gameTitleDisplay'
import { groupGamesByTitle } from 'common/externalGameGroups'
import type { GhostSearchResult } from 'common/types/plugins'

describe('nome limpo do jogo', () => {
  it('remove versão, plataforma e extras dos títulos reais das fontes', () => {
    expect(displayGameTitle('Minecraft Dungeons II (v1.1.3.0 + Co-op)')).toBe(
      'Minecraft Dungeons II'
    )
    expect(
      displayGameTitle('Minecraft Dungeons II PC Game Download (v1.1.2.0)')
    ).toBe('Minecraft Dungeons II')
    expect(
      displayGameTitle('Minecraft Dungeons II Switch NSP + Update (eShop)')
    ).toBe('Minecraft Dungeons II')
    expect(
      displayGameTitle(
        'Minecraft Dungeons Free Download (v1.17.0.0 + ALL DLC + Online)'
      )
    ).toBe('Minecraft Dungeons')
    expect(displayGameTitle('Black Myth: Wukong Build 18017015')).toBe(
      'Black Myth: Wukong'
    )
    expect(displayGameTitle('S.T.A.L.K.E.R. 2: Heart of Chornobyl')).toBe(
      'S.T.A.L.K.E.R. 2: Heart of Chornobyl'
    )
  })

  it('gera uma única sugestão por jogo, sem descrições de imagem nem DLC', () => {
    // Exatamente a lista do print do usuário.
    expect(
      cleanGameSuggestions([
        'Minecraft Dungeons II (v1.1.3.0 + Co-op)',
        'Minecraft Dungeons II',
        'Minecraft Dungeons II PC Game Download (v1.1.2.0)',
        'Minecraft Dungeons II Nintendo Switch cover art featuring a character wielding a glowing sword in a dark fantasy dungeon with glowing orbs and towering ruins',
        'Minecraft Dungeons II Switch NSP + Update (eShop)',
        'Minecraft Dungeons II Deluxe Upgrade',
        'Minecraft Dungeons'
      ])
    ).toEqual(['Minecraft Dungeons II', 'Minecraft Dungeons'])
  })
})

describe('agrupamento das fontes', () => {
  const source = (
    providerId: string,
    title: string,
    version: string
  ): GhostSearchResult => ({
    id: `${providerId}-${version}`,
    title,
    version,
    providerId,
    providerName: providerId,
    platform: 'windows'
  })

  it('usa o nome limpo e lista a build mais recente primeiro', () => {
    const [group] = groupGamesByTitle([
      source(
        'a',
        'Minecraft Dungeons II PC Game Download (v1.1.2.0)',
        'v1.1.2.0'
      ),
      source('b', 'Minecraft Dungeons II (v1.1.3.0 + Co-op)', 'v1.1.3.0'),
      source('c', 'Minecraft Dungeons II Free Download (v1.1.1.0)', 'v1.1.1.0')
    ])
    expect(group.canonicalTitle).toBe('Minecraft Dungeons II')
    expect(group.allSources.map((s) => s.version)).toEqual([
      'v1.1.3.0',
      'v1.1.2.0',
      'v1.1.1.0'
    ])
    expect(group.mainGame.version).toBe('v1.1.3.0')
  })
})
