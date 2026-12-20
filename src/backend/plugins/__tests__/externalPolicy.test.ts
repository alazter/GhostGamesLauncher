import {
  isSyntheticExternalGameId,
  normalizeExternalGameUrl,
  replacementOperation
} from '../externalPolicy'
import type {
  ExternalInstallation,
  GhostSearchResult
} from 'common/types/plugins'

function makeInstallation(
  overrides: Partial<ExternalInstallation> = {},
  gameOverrides: Partial<GhostSearchResult> = {}
): ExternalInstallation {
  return {
    id: '06398321-6a50-4e20-9059-97dff3336e0e',
    appName: 'external-06398321-6a50-4e20-9059-97dff3336e0e',
    directory: 'S:\\Games\\Graveyard Keeper 2',
    executable: 'S:\\Games\\Graveyard Keeper 2\\GraveyardKeeper2.exe',
    installedAt: '2026-11-08T20:06:46.637Z',
    autoBackup: true,
    autoUpdate: true,
    history: [],
    ...overrides,
    game: {
      id: 'https://ankergames.net/game/graveyard-keeper-2',
      pageUrl: 'https://ankergames.net/game/graveyard-keeper-2',
      title: 'Graveyard Keeper 2',
      providerId: 'com.ghost.ankergames-source',
      providerName: 'AnkerGames',
      platform: 'windows',
      version: 'v1.010',
      ...gameOverrides
    }
  }
}

describe('externalPolicy replacementOperation', () => {
  it('allows exact id and edition update on the same store', () => {
    const previous = makeInstallation()
    const next: GhostSearchResult = {
      ...previous.game,
      version: 'V 1.013.5'
    }
    expect(replacementOperation(previous, next)).toBe('update')
  })

  it('allows updating a reconstituted installation whose game.id is external-<uuid> without pageUrl', () => {
    const previous = makeInstallation(
      {
        availableUpdate: {
          id: 'https://ankergames.net/game/graveyard-keeper-2',
          pageUrl: 'https://ankergames.net/game/graveyard-keeper-2',
          title: 'Graveyard Keeper 2',
          providerId: 'com.ghost.ankergames-source',
          providerName: 'AnkerGames',
          platform: 'windows',
          version: 'V 1.013.5'
        }
      },
      {
        id: 'external-06398321-6a50-4e20-9059-97dff3336e0e',
        pageUrl: undefined
      }
    )
    const next: GhostSearchResult = {
      id: 'https://ankergames.net/game/graveyard-keeper-2',
      pageUrl: 'https://ankergames.net/game/graveyard-keeper-2',
      title: 'Graveyard Keeper 2',
      providerId: 'com.ghost.ankergames-source',
      providerName: 'AnkerGames',
      platform: 'windows',
      version: 'V 1.013.5'
    }
    expect(replacementOperation(previous, next)).toBe('update')
  })

  it('allows updating when game.id is a local sideload nanoid but pageUrl matches the store entry', () => {
    const previous = makeInstallation(
      {
        id: '5Ez7e8XFujeBZujTGpnYCE',
        appName: '5Ez7e8XFujeBZujTGpnYCE'
      },
      {
        id: '5Ez7e8XFujeBZujTGpnYCE',
        pageUrl: 'https://www.AnkerGames.net/game/outbound/',
        title: 'Outbound'
      }
    )
    const next: GhostSearchResult = {
      id: 'https://ankergames.net/game/outbound',
      pageUrl: 'https://ankergames.net/game/outbound',
      title: 'Outbound',
      providerId: 'com.ghost.ankergames-source',
      providerName: 'AnkerGames',
      platform: 'windows',
      version: 'v1.2'
    }
    expect(replacementOperation(previous, next)).toBe('update')
  })

  it('matches by canonical pageUrl even if the local library title is shortened', () => {
    const previous = makeInstallation(
      {
        id: 'iCTx954JCCTBB8tNvtmM7F',
        appName: 'iCTx954JCCTBB8tNvtmM7F'
      },
      {
        id: 'iCTx954JCCTBB8tNvtmM7F',
        pageUrl: 'https://steamrip.com/punch-club-2-fast-forward-free-download-g1/',
        title: 'Punch Club 2',
        providerId: 'com.ghost.steamrip-source',
        providerName: 'SteamRIP'
      }
    )
    const next: GhostSearchResult = {
      id: 'https://steamrip.com/punch-club-2-fast-forward-free-download-g1/',
      pageUrl: 'https://steamrip.com/punch-club-2-fast-forward-free-download-g1/',
      title: 'Punch Club 2: Fast Forward Free Download (v1.23)',
      providerId: 'com.ghost.steamrip-source',
      providerName: 'SteamRIP',
      platform: 'windows',
      version: 'v1.23'
    }
    expect(replacementOperation(previous, next)).toBe('update')
  })

  it('allows same-store slug rotation when normalized title and edition match', () => {
    const previous = makeInstallation(
      {},
      {
        id: 'https://steamrip.com/punch-club-2-fast-forward-free-download-g1/',
        pageUrl:
          'https://steamrip.com/punch-club-2-fast-forward-free-download-g1/',
        title: 'Punch Club 2: Fast Forward',
        providerId: 'com.ghost.steamrip-source',
        providerName: 'SteamRIP'
      }
    )
    const next: GhostSearchResult = {
      id: 'https://steamrip.com/punch-club-2-fast-forward-free-download-g2/',
      pageUrl: 'https://steamrip.com/punch-club-2-fast-forward-free-download-g2/',
      title: 'Punch Club 2: Fast Forward Free Download (v1.25)',
      providerId: 'com.ghost.steamrip-source',
      providerName: 'SteamRIP',
      platform: 'windows',
      version: 'v1.25'
    }
    expect(replacementOperation(previous, next)).toBe('update')
  })

  it('rejects a different game or sequel from the same store', () => {
    const previous = makeInstallation(
      {},
      {
        id: 'external-06398321-6a50-4e20-9059-97dff3336e0e',
        pageUrl: undefined,
        title: 'Graveyard Keeper 2'
      }
    )
    const differentGame: GhostSearchResult = {
      id: 'https://ankergames.net/game/graveyard-keeper',
      pageUrl: 'https://ankergames.net/game/graveyard-keeper',
      title: 'Graveyard Keeper',
      providerId: 'com.ghost.ankergames-source',
      providerName: 'AnkerGames',
      platform: 'windows'
    }
    expect(() => replacementOperation(previous, differentGame)).toThrow(
      'A atualização precisa corresponder ao mesmo jogo e edição.'
    )
  })

  it('rejects different editions or edition qualifiers on the same store', () => {
    const previous = makeInstallation(
      {},
      {
        id: 'https://ankergames.net/game/the-last-of-us',
        pageUrl: 'https://ankergames.net/game/the-last-of-us',
        title: 'The Last of Us'
      }
    )
    const remastered: GhostSearchResult = {
      id: 'https://ankergames.net/game/the-last-of-us-remastered',
      pageUrl: 'https://ankergames.net/game/the-last-of-us-remastered',
      title: 'The Last of Us Remastered',
      providerId: 'com.ghost.ankergames-source',
      providerName: 'AnkerGames',
      platform: 'windows'
    }
    expect(() => replacementOperation(previous, remastered)).toThrow(
      'A atualização precisa corresponder ao mesmo jogo e edição.'
    )

    const withEdition = makeInstallation({}, { edition: 'Standard' })
    const otherEdition: GhostSearchResult = {
      ...withEdition.game,
      edition: 'Deluxe'
    }
    expect(() => replacementOperation(withEdition, otherEdition)).toThrow(
      'A atualização precisa corresponder ao mesmo jogo e edição.'
    )
  })

  it('returns switch-source when providerId differs', () => {
    const previous = makeInstallation()
    const next: GhostSearchResult = {
      ...previous.game,
      providerId: 'com.ghost.steamrip-source',
      providerName: 'SteamRIP'
    }
    expect(replacementOperation(previous, next)).toBe('switch-source')
  })

  it('identifies synthetic external ids and normalizes store URLs', () => {
    expect(
      isSyntheticExternalGameId(
        'external-06398321-6a50-4e20-9059-97dff3336e0e',
        'external-06398321-6a50-4e20-9059-97dff3336e0e'
      )
    ).toBe(true)
    expect(
      isSyntheticExternalGameId(
        '5Ez7e8XFujeBZujTGpnYCE',
        '5Ez7e8XFujeBZujTGpnYCE'
      )
    ).toBe(true)
    expect(
      isSyntheticExternalGameId(
        'https://ankergames.net/game/graveyard-keeper-2',
        'external-06398321-6a50-4e20-9059-97dff3336e0e'
      )
    ).toBe(false)
    expect(
      normalizeExternalGameUrl('HTTPS://www.AnkerGames.net/game/Outbound/')
    ).toBe('ankergames.net/game/outbound')
  })
})
