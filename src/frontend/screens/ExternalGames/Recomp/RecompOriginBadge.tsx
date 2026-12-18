import { useNavigate } from 'react-router-dom'
import RecompLogo from './RecompLogo'
import { buildRecompDetailsRoute, recompLauncherUrl } from './recompLinks'

export { buildRecompDetailsRoute, recompLauncherUrl }

/**
 * Origem de um jogo instalado pelo Recomp: loja "Recomps" com o logo do RecompLauncher.
 * Clicar leva diretamente para "Detalhes do jogo" daquele respectivo Recomp no Ghost.
 */
export default function RecompOriginBadge({
  recompId,
  title
}: {
  recompId: string
  title?: string
}) {
  const navigate = useNavigate()
  return (
    <button
      type="button"
      className="externalSourceBadge recompOriginBadge"
      title={`Abrir detalhes de ${title || recompId} em Buscar Jogos`}
      onClick={(event) => {
        event.stopPropagation()
        navigate(buildRecompDetailsRoute(recompId, title))
      }}
      style={{ cursor: 'pointer', font: 'inherit' }}
    >
      <RecompLogo size={14} />
      Recomps
    </button>
  )
}
