import type { GameInfo } from 'common/types'

type GameOverride = NonNullable<GameInfo['overrides']>

const overridesEqual = (a?: GameOverride, b?: GameOverride): boolean => {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.title === b.title &&
    a.art_cover === b.art_cover &&
    a.art_square === b.art_square &&
    a.art_background === b.art_background &&
    a.version === b.version &&
    a.is_manual === b.is_manual
  )
}

export const attachGameOverrides = (
  games: GameInfo[],
  overrides: Record<string, GameOverride>,
  options?: { syncSideloadTitle?: boolean }
): GameInfo[] => {
  if (!games) return []
  const syncSideloadTitle = Boolean(options?.syncSideloadTitle)
  let changed = false
  const next = games.map((game) => {
    const override = overrides[game.app_name]
    if (!override) {
      if (!game.overrides) return game
      changed = true
      const copy = { ...game }
      delete copy.overrides
      return copy
    }
    const trimmedTitle = override.title?.trim()
    const nextTitle =
      syncSideloadTitle && game.runner === 'sideload' && trimmedTitle
        ? trimmedTitle
        : game.title
    if (overridesEqual(game.overrides, override) && nextTitle === game.title) {
      return game
    }
    changed = true
    return { ...game, title: nextTitle, overrides: override }
  })
  return changed ? next : games
}
