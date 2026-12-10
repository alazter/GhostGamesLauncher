import RecompLogo from './RecompLogo'

/** Página do projeto no site do RecompLauncher (ex.: https://recomplauncher.com/game/mkw-recomp). */
export const recompLauncherUrl = (recompId: string) =>
  `https://recomplauncher.com/game/${encodeURIComponent(recompId)}`

/**
 * Origem de um jogo instalado pelo Recomp: loja "Recomps" com o logo do RecompLauncher. Clicar abre a página
 * do projeto daquele jogo no recomplauncher.com.
 */
export default function RecompOriginBadge({ recompId }: { recompId: string }) {
  const url = recompLauncherUrl(recompId)
  return (
    <button
      type="button"
      className="externalSourceBadge recompOriginBadge"
      title={`Recomps · RecompLauncher\nAbrir o projeto no site: ${url}`}
      onClick={(event) => {
        event.stopPropagation()
        window.api.openExternalUrl(url)
      }}
      style={{ cursor: 'pointer', font: 'inherit' }}
    >
      <RecompLogo size={14} />
      Recomps
    </button>
  )
}
