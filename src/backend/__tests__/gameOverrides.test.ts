import { attachGameOverrides } from 'frontend/helpers/gameOverrides'
import {
  MAX_GAME_TITLE_LENGTH,
  MAX_GAME_TITLE_LINES,
  sanitizeEditableGameTitle
} from 'common/gameTitleDisplay'
import {
  RECOMP_ORIGIN_NAMES,
  resolveRecompOriginName
} from 'frontend/screens/ExternalGames/Recomp/RecompPlatformLogo'
import { resolveGitPlatform } from 'frontend/screens/ExternalGames/Recomp/GitPlatformIcon'
import {
  buildRecompDetailsRoute,
  recompLauncherUrl
} from 'frontend/screens/ExternalGames/Recomp/recompLinks'
import {
  createDefaultLayout,
  distributeSectionsColumnMajor,
  normalizeLayout
} from 'frontend/screens/Library/components/InlineGameSettings/settingsLayout'
import type { GameInfo } from 'common/types'

const makeGame = (
  app_name: string,
  title: string,
  runner: GameInfo['runner'] = 'sideload'
): GameInfo => ({
  app_name,
  title,
  runner,
  art_cover: '',
  art_square: '',
  is_installed: true,
  canRunOffline: true,
  install: {}
})

describe('attachGameOverrides', () => {
  test('preserves exact array and item references when overrides do not change', () => {
    const games = [
      {
        ...makeGame('g1', 'Mario Kart 8', 'sideload'),
        overrides: { title: 'Mario Kart 8', is_manual: true }
      },
      makeGame('g2', 'Zelda', 'steam')
    ]
    const overrides = {
      g1: { title: 'Mario Kart 8', is_manual: true }
    }

    const result = attachGameOverrides(games, overrides, {
      syncSideloadTitle: true
    })

    expect(result).toBe(games)
    expect(result[0]).toBe(games[0])
    expect(result[1]).toBe(games[1])
  })

  test('updates only the changed game object and syncs sideload title when requested', () => {
    const g1 = makeGame('recomp-mk8-online', 'Mario Kart 8 Online', 'sideload')
    const g2 = makeGame('recomp-sm64', 'Super Mario 64', 'sideload')
    const games = [g1, g2]

    const result = attachGameOverrides(
      games,
      {
        'recomp-mk8-online': { title: 'Mario Kart 8 Deluxe', is_manual: true }
      },
      { syncSideloadTitle: true }
    )

    expect(result).not.toBe(games)
    expect(result[0]).not.toBe(g1)
    expect(result[0].title).toBe('Mario Kart 8 Deluxe')
    expect(result[0].overrides?.title).toBe('Mario Kart 8 Deluxe')
    expect(result[1]).toBe(g2)
  })

  test('keeps canonical store title intact for non-sideload runners', () => {
    const steamGame = makeGame('1086940', "Baldur's Gate 3", 'steam')
    const result = attachGameOverrides(
      [steamGame],
      {
        '1086940': { title: 'BG3', is_manual: true }
      },
      { syncSideloadTitle: true }
    )

    expect(result[0].title).toBe("Baldur's Gate 3")
    expect(result[0].overrides?.title).toBe('BG3')
  })

  test('removes stale override property when entry is cleared', () => {
    const gameWithOverride = {
      ...makeGame('1086940', "Baldur's Gate 3", 'steam'),
      overrides: { title: 'BG3', is_manual: true }
    }

    const result = attachGameOverrides([gameWithOverride], {})
    expect(result[0].overrides).toBeUndefined()
    expect(result[0].title).toBe("Baldur's Gate 3")
  })
})

describe('sanitizeEditableGameTitle', () => {
  test('accepts complete long titles like Super Mario Bros. Wonder Meetup in Ballabel Park without cutting at 40 chars', () => {
    const fullTitle = 'Super Mario Bros. Wonder Meetup in Ballabel Park'
    expect(fullTitle.length).toBe(48)
    expect(MAX_GAME_TITLE_LINES).toBe(2)
    expect(MAX_GAME_TITLE_LENGTH).toBeGreaterThanOrEqual(fullTitle.length)
    expect(sanitizeEditableGameTitle(fullTitle)).toBe(fullTitle)
  })

  test('strips line breaks and caps at MAX_GAME_TITLE_LENGTH', () => {
    expect(sanitizeEditableGameTitle('Super Mario\nBros.\r\nWonder')).toBe(
      'Super Mario Bros. Wonder'
    )
    const oversized = 'A'.repeat(MAX_GAME_TITLE_LENGTH + 20)
    expect(sanitizeEditableGameTitle(oversized)).toHaveLength(
      MAX_GAME_TITLE_LENGTH
    )
  })
})

describe('resolveRecompOriginName', () => {
  test('prefers explicit catalog originName and falls back to official console names', () => {
    expect(resolveRecompOriginName('switch', 'Nintendo Switch')).toBe(
      'Nintendo Switch'
    )
    expect(resolveRecompOriginName('switch2')).toBe('Nintendo Switch 2')
    expect(resolveRecompOriginName('3ds')).toBe('Nintendo 3DS')
    expect(resolveRecompOriginName('n64')).toBe('Nintendo 64')
    expect(resolveRecompOriginName('x360')).toBe('Xbox 360')
    expect(resolveRecompOriginName('ps2')).toBe('PlayStation 2')
    expect(Object.keys(RECOMP_ORIGIN_NAMES).length).toBeGreaterThanOrEqual(35)
  })

  test('places recomp-info as its own half-width section right after version in saved layouts', () => {
    const def = createDefaultLayout()
    const geralIds = def.tabs[0].sections.map((s) => s.id)
    expect(geralIds.indexOf('recomp-info')).toBe(
      geralIds.indexOf('version') + 1
    )
    expect(
      def.tabs[0].sections.find((s) => s.id === 'recomp-info')?.width
    ).toBe('half')

    // Simula um layout antigo salvo no localStorage sem recomp-info
    const legacyLayout = {
      version: 2,
      tabs: def.tabs.map((tab) => ({
        ...tab,
        sections: tab.sections.filter((s) => s.id !== 'recomp-info')
      }))
    }
    const normalized = normalizeLayout(legacyLayout)
    const ids = normalized.tabs[0].sections.map((s) => s.id)
    expect(ids.indexOf('recomp-info')).toBe(ids.indexOf('version') + 1)
    expect(
      normalized.tabs[0].sections.find((s) => s.id === 'recomp-info')?.width
    ).toBe('half')
  })

  test('distributes half-width sections column-major (1 5 / 2 6 / 3 7 / 4 8) and preserves full-width breaks', () => {
    const eight = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
      id: String(n),
      width: 'half' as const
    }))
    const ordered8 = distributeSectionsColumnMajor(eight)
    expect(ordered8.map((x) => `${x.id}:${x.gridColumn}`)).toEqual([
      '1:1',
      '5:2',
      '2:1',
      '6:2',
      '3:1',
      '7:2',
      '4:1',
      '8:2'
    ])

    const sevenPlusFull = [
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => ({
        id: String(n),
        width: 'half' as const
      })),
      { id: 'full-1', width: 'full' as const },
      { id: '9', width: 'half' as const },
      { id: '10', width: 'half' as const }
    ]
    const orderedMixed = distributeSectionsColumnMajor(sevenPlusFull)
    expect(orderedMixed.map((x) => `${x.id}:${x.gridColumn}`)).toEqual([
      '1:1',
      '5:2',
      '2:1',
      '6:2',
      '3:1',
      '7:2',
      '4:1',
      'full-1:1 / -1',
      '9:1',
      '10:2'
    ])
  })
})

describe('resolveGitPlatform & buildRecompDetailsRoute', () => {
  test('identifies GitHub, GitLab, Codeberg, Bitbucket, Gitea, Forgejo and generic Git hosts', () => {
    expect(
      resolveGitPlatform({ url: 'https://github.com/xcoffeetommyx/nsmb-ds' })
    ).toEqual({ id: 'github', label: 'GitHub' })
    expect(
      resolveGitPlatform({
        url: 'https://gitlab.com/team/recomp',
        host: 'gitlab'
      })
    ).toEqual({ id: 'gitlab', label: 'GitLab' })
    expect(
      resolveGitPlatform({
        url: 'https://codeberg.org/dev/project',
        host: 'forgejo'
      })
    ).toEqual({ id: 'codeberg', label: 'Codeberg' })
    expect(
      resolveGitPlatform({ url: 'https://bitbucket.org/dev/project' })
    ).toEqual({ id: 'bitbucket', label: 'Bitbucket' })
    expect(
      resolveGitPlatform({ url: 'https://gitea.example.org/dev/project' })
    ).toEqual({ id: 'gitea', label: 'Gitea' })
    expect(
      resolveGitPlatform({
        url: 'https://git.magicbean.dev/MagicBeanDev/Longshot',
        host: 'forgejo',
        hostName: 'git.magicbean.dev'
      })
    ).toEqual({ id: 'forgejo', label: 'git.magicbean.dev' })
    expect(
      resolveGitPlatform({ url: 'https://git.sr.ht/~author/project' })
    ).toEqual({ id: 'git', label: 'git.sr.ht' })
    expect(
      resolveGitPlatform({ url: 'https://recomplauncher.com/game/nsmb-ds' })
    ).toEqual({ id: 'git', label: 'Git' })
  })

  test('builds internal ExternalGames details route targeting the exact Recomp project', () => {
    expect(
      buildRecompDetailsRoute('nsmb-ds-vanilla', 'New Super Mario Bros.')
    ).toBe('/external-games?recomp=nsmb-ds-vanilla&q=New+Super+Mario+Bros.')
    expect(buildRecompDetailsRoute('country-box--dkctf')).toBe(
      '/external-games?recomp=country-box--dkctf'
    )
    expect(buildRecompDetailsRoute('  ', '  ')).toBe('/external-games')
    expect(recompLauncherUrl('nsmb-ds-vanilla')).toBe(
      'https://recomplauncher.com/game/nsmb-ds-vanilla'
    )
    expect(recompLauncherUrl('country-box--dkctf')).toBe(
      'https://recomplauncher.com/game/country-box'
    )
  })
})
