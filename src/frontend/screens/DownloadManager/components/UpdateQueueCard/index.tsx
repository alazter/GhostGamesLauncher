import { memo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { GameInfo } from 'common/types'
import CachedImage from 'frontend/components/UI/CachedImage'
import StoreLogos from 'frontend/components/UI/StoreLogos'
import fallbackImage from 'frontend/assets/heroic_card.jpg'
import { getStoreName } from 'frontend/helpers'
import { updateGame } from 'frontend/helpers/library'
import { useChooseDownloadModal } from 'frontend/state/ChooseDownloadModal'
import {
  requestOpenGameInlineSettings,
  shouldIgnoreCardNavigationClick
} from 'frontend/helpers/openGameInlineSettings'
import { NeonCloseButton, NeonUpdateButton } from '../NeonCardButtons'
import '../DownloadManagerItem/index.css'
import './index.css'

/** Espera a janela "Escolher download" (jogos do Ghost) fechar antes de seguir para o próximo jogo. */
function waitChooseDownloadModalClosed(): Promise<void> {
  if (!useChooseDownloadModal.getState().isOpen) return Promise.resolve()
  return new Promise((resolve) => {
    const stop = useChooseDownloadModal.subscribe((state) => {
      if (!state.isOpen) {
        stop()
        resolve()
      }
    })
  })
}

/**
 * Atualiza um jogo pelo mesmo caminho do botão de atualizar da Biblioteca:
 * recomp baixa a versão nova do RecompLauncher (ou só recompila se já baixou),
 * jogo do Ghost abre a escolha da fonte da atualização, loja oficial usa o próprio runner.
 */
export async function runGameUpdate(game: GameInfo): Promise<void> {
  const recompId = game.install?.recompId
  if (recompId) {
    const info = await window.api
      .recompVersionInfo(recompId)
      .catch(() => undefined)
    await (
      info && !info.updateAvailable
        ? window.api.recompReapply(recompId)
        : window.api.recompInstall(recompId)
    ).catch(() => undefined)
    return
  }
  await updateGame({
    appName: game.app_name,
    runner: game.runner,
    gameInfo: game
  })
  await waitChooseDownloadModalClosed()
}

/** Card de "Na fila" para jogo ou recomp com atualização pendente. */
export default memo(function UpdateQueueCard({
  game,
  onDismiss
}: {
  game: GameInfo
  onDismiss: (appName: string) => void
}) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const isRecomp = Boolean(game.install?.recompId)
  const cover = game.art_square || game.art_cover || fallbackImage
  const hero = game.art_background || game.art_cover
  const storeName = isRecomp
    ? 'RecompLauncher'
    : getStoreName(game.runner, 'Ghost')

  const handleUpdate = async () => {
    if (busy) return
    setBusy(true)
    try {
      await runGameUpdate(game)
    } finally {
      setBusy(false)
    }
  }

  const handleCardClick = (e: React.MouseEvent) => {
    if (shouldIgnoreCardNavigationClick(e.target)) return
    requestOpenGameInlineSettings(
      {
        appName: game.app_name,
        runner: game.runner,
        recompId: game.install?.recompId,
        title: game.title,
        fallbackGame: game,
        fromDownloads: true
      },
      navigate
    )
  }

  return (
    <div
      className="dmQueueCard dmUpdateQueueCard"
      onClick={handleCardClick}
      style={{ cursor: 'pointer' }}
      title={`Abrir configurações de ${game.title}`}
    >
      {hero ? (
        <div className="dmGlassBgContainer">
          <CachedImage
            src={hero}
            fallback={cover}
            alt=""
            className="dmGlassBgImg"
          />
          <div className="dmGlassOverlay" />
        </div>
      ) : null}
      <div className="dmQueueLeft">
        <div className="dmQueueCoverWrapper">
          <CachedImage
            src={cover}
            fallback={fallbackImage}
            alt={game.title}
            className="dmQueueCoverImg"
          />
        </div>
        <div className="dmQueueInfo">
          <span className="dmQueueTitle" title={game.title}>
            {game.title}
          </span>
          <span className="dmQueueStatus dmUpdatePendingStatus">
            {busy ? 'Iniciando atualização…' : 'Atualização disponível'} ·{' '}
            {isRecomp ? 'Recomp' : storeName}
          </span>
        </div>
      </div>

      <div className="dmQueueRight">
        <div className="dmStoreLogoFloating" title={storeName}>
          <StoreLogos
            runner={game.runner}
            appName={game.app_name}
            className="dmStoreLogoSvg"
          />
        </div>
        <NeonUpdateButton
          title={`Atualizar ${game.title} agora`}
          disabled={busy}
          onClick={() => void handleUpdate()}
        />
        <NeonCloseButton
          title="Remover da lista"
          ariaLabel={`Remover ${game.title} da lista de atualizações`}
          onClick={() => onDismiss(game.app_name)}
        />
      </div>
    </div>
  )
})
