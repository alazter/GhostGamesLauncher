/** Página do projeto no site do RecompLauncher (ex.: https://recomplauncher.com/game/mkw-recomp). */
export const recompLauncherUrl = (recompId: string) => {
  const baseId = recompId.split('--')[0] || recompId
  return `https://recomplauncher.com/game/${encodeURIComponent(baseId)}`
}

/**
 * Rota interna para abrir diretamente "Detalhes do jogo" na tela de Buscar Jogos
 * com o respectivo projeto Recomp já selecionado.
 */
export function buildRecompDetailsRoute(
  recompId: string,
  title?: string
): string {
  const search = new URLSearchParams()
  const id = recompId.trim()
  if (id) search.set('recomp', id)
  const cleanTitle = (title || '').trim()
  if (cleanTitle) search.set('q', cleanTitle)
  const queryString = search.toString()
  return queryString ? `/external-games?${queryString}` : '/external-games'
}
