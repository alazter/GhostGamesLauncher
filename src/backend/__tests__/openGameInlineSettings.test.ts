import type { GameInfo } from 'common/types'
import {
  OPEN_GAME_INLINE_SETTINGS_EVENT,
  buildExternalFallbackGame,
  buildRecompFallbackGame,
  consumePendingInlineSettingsTarget,
  isGameReadyToPlayFromDownloads,
  requestOpenGameInlineSettings,
  resolveLibraryGameForSettings,
  shouldIgnoreCardNavigationClick
} from 'frontend/helpers/openGameInlineSettings'

describe('openGameInlineSettings helper', () => {
  beforeAll(() => {
    ;(global as any).window = global
    ;(global as any).CustomEvent = class CustomEvent<T = unknown> {
      type: string
      detail?: T
      constructor(type: string, init?: { detail?: T }) {
        this.type = type
        this.detail = init?.detail
      }
    }
  })

  beforeEach(() => {
    ;(global as any).window.dispatchEvent = jest.fn()
    ;(global as any).window.getSelection = jest.fn(() => ({
      toString: () => ''
    }))
    consumePendingInlineSettingsTarget()
  })

  it('stores pending target, dispatches event, and navigates to /', () => {
    const navigate = jest.fn()
    const target = {
      appName: 'recomp-nsmb-ds',
      runner: 'sideload' as const,
      recompId: 'nsmb-ds',
      title: 'NSMB DS Vanilla+'
    }

    requestOpenGameInlineSettings(target, navigate)

    expect(navigate).toHaveBeenCalledWith('/', {
      state: { openGameSettingsTarget: target }
    })
    expect((global as any).window.dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: OPEN_GAME_INLINE_SETTINGS_EVENT,
        detail: target
      })
    )
    expect(consumePendingInlineSettingsTarget()).toEqual(target)
    expect(consumePendingInlineSettingsTarget()).toBeNull()
  })

  it('resolves exact library games by appName+runner, recompId, or normalized title', () => {
    const steamGame = {
      app_name: '431960',
      title: 'Wallpaper Engine',
      runner: 'steam'
    } as GameInfo
    const recompGame = {
      app_name: 'recomp-nsmb-ds',
      title: 'NSMB DS Vanilla+',
      runner: 'sideload',
      install: { recompId: 'nsmb-ds', platform: 'Windows' }
    } as GameInfo
    const externalGame = {
      app_name: 'external-defilade-1',
      title: 'Defilade',
      runner: 'sideload'
    } as GameInfo
    const library = [steamGame, recompGame, externalGame]

    expect(
      resolveLibraryGameForSettings(library, {
        appName: '431960',
        runner: 'steam'
      })
    ).toEqual({ game: steamGame, fromLibrary: true })

    expect(
      resolveLibraryGameForSettings(library, {
        recompId: 'nsmb-ds',
        runner: 'sideload'
      })
    ).toEqual({ game: recompGame, fromLibrary: true })

    expect(
      resolveLibraryGameForSettings(library, {
        title: '  defilade ',
        runner: 'sideload'
      })
    ).toEqual({ game: externalGame, fromLibrary: true })
  })

  it('falls back to transient GameInfo when game is still in manual queue / downloading', () => {
    const fallback = buildRecompFallbackGame({
      id: 'fire-emblem-fw',
      title: "Fire Emblem: Fortune's Weave",
      version: '0.4.0'
    })

    const resolved = resolveLibraryGameForSettings([], {
      appName: 'recomp-fire-emblem-fw',
      runner: 'sideload',
      recompId: 'fire-emblem-fw',
      title: "Fire Emblem: Fortune's Weave",
      fallbackGame: fallback,
      allowTransient: true
    })

    expect(resolved).toEqual({ game: fallback, fromLibrary: false })
    expect(resolved?.game.install?.recompId).toBe('fire-emblem-fw')
  })

  it('builds external fallback GameInfo cleanly', () => {
    const fallback = buildExternalFallbackGame(
      {
        id: 'job-1',
        installationId: 'inst-42',
        status: 'downloading',
        operation: 'install',
        targetDirectory: 'N:\\Games\\Defilade',
        game: {
          id: 'g-1',
          title: 'Defilade',
          providerId: 'com.ghost.zeigames-source',
          providerName: 'ZeiGames',
          platform: 'windows',
          coverUrl: 'https://img.test/defilade.jpg'
        },
        source: { id: 'src', name: 'Direct', type: 'direct', url: 'https://x' },
        bytes: 0,
        candidates: []
      } as any,
      'https://img.test/override.jpg'
    )

    expect(fallback.app_name).toBe('external-inst-42')
    expect(fallback.title).toBe('Defilade')
    expect(fallback.runner).toBe('sideload')
    expect(fallback.art_cover).toBe('https://img.test/override.jpg')
  })

  it('ignores clicks on buttons, links, dialogs, and text selections', () => {
    const fakeButtonChild = {
      closest: (selector: string) => (selector.includes('button') ? {} : null)
    } as unknown as EventTarget
    const fakePlainBody = {
      closest: () => null
    } as unknown as EventTarget

    expect(shouldIgnoreCardNavigationClick(fakeButtonChild)).toBe(true)
    expect(shouldIgnoreCardNavigationClick(fakePlainBody)).toBe(false)

    ;(global as any).window.getSelection = jest.fn(() => ({
      toString: () => '01006FE013472000'
    }))
    expect(shouldIgnoreCardNavigationClick(fakePlainBody)).toBe(true)
  })

  it('decides whether Back to Downloads replaces Play or sits beside Play', () => {
    // Instalado e pronto -> fica ao lado do botão Play (true)
    expect(
      isGameReadyToPlayFromDownloads({
        isInstalled: true,
        status: 'done',
        recompNeedsPrepare: false,
        recompPreparing: false,
        hasIncompleteExternalJob: false
      })
    ).toBe(true)

    // Não instalado (ex.: Recomp em fila manual) -> substitui o botão Play (false)
    expect(
      isGameReadyToPlayFromDownloads({
        isInstalled: false
      })
    ).toBe(false)

    // Baixando / na fila / recompilando / preparo pendente / job externo em andamento -> substitui o botão Play (false)
    expect(
      isGameReadyToPlayFromDownloads({
        isInstalled: true,
        status: 'installing'
      })
    ).toBe(false)
    expect(
      isGameReadyToPlayFromDownloads({
        isInstalled: true,
        status: 'queued'
      })
    ).toBe(false)
    expect(
      isGameReadyToPlayFromDownloads({
        isInstalled: true,
        recompNeedsPrepare: true
      })
    ).toBe(false)
    expect(
      isGameReadyToPlayFromDownloads({
        isInstalled: true,
        hasIncompleteExternalJob: true
      })
    ).toBe(false)
  })
})
