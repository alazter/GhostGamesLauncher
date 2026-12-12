import { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faTag,
  faSpinner,
  faShieldAlt,
  faBolt,
  faSyncAlt
} from '@fortawesome/free-solid-svg-icons'
import { GameInfo } from 'common/types'
import { DetectedVersionResult } from 'common/types/ipc'
import {
  useExternalGames,
  SourceBadge
} from 'frontend/screens/ExternalGames/shared'
import { openChooseDownloadModal } from 'frontend/state/ChooseDownloadModal'
import {
  installedReleaseCandidate,
  formatSourceReleaseDate
} from 'common/externalReleaseInfo'
import InstalledReleaseLabel from './InstalledReleaseLabel'
import RecompVersionBadge from './RecompVersionBadge'

interface GameVersionBadgeProps {
  game: GameInfo
  /** Mostra a busca manual de update como um botão redondo só com as setas. */
  circularCheckButton?: boolean
  /** Uma linha só (card Versão da aba Geral): sem a loja, versão e data lado a lado. */
  inline?: boolean
}

/** Recomps usam a versão do catálogo do RecompLauncher; os demais, o rastreio de versão do Ghost. */
export default function GameVersionBadge(props: GameVersionBadgeProps) {
  const isRecomp = Boolean(
    props.game.install?.recompId || props.game.app_name.startsWith('recomp-')
  )
  return isRecomp ? (
    <RecompVersionBadge {...props} />
  ) : (
    <GhostVersionBadge {...props} />
  )
}

function GhostVersionBadge({
  game,
  circularCheckButton = false,
  inline = false
}: GameVersionBadgeProps) {
  const navigate = useNavigate()
  const [versionInfo, setVersionInfo] = useState<DetectedVersionResult | null>(
    null
  )
  const [loading, setLoading] = useState(false)
  const { state: extState } = useExternalGames()
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [checkError, setCheckError] = useState('')
  const [updating, _setUpdating] = useState(false)

  const extInstallation = useMatchedExternalInstallation(game)

  const [isResolvingDate, setIsResolvingDate] = useState(false)

  useEffect(() => {
    let isMounted = true
    if (!game || !game.app_name) return

    async function loadVersion() {
      setLoading(true)
      try {
        const res: DetectedVersionResult | null = extInstallation
          ? installedReleaseCandidate(extInstallation.game).version
            ? {
                version: installedReleaseCandidate(extInstallation.game)
                  .version!,
                source: 'manifest',
                details: `Versão instalada registrada pelo Ghost · ${extInstallation.game.providerName}`
              }
            : null
          : await window.api.detectGameVersion(game)
        if (!isMounted) return

        if (res) {
          if (res.isDate && res.rawDate) {
            // Exibe a data de compilação temporariamente e resolve na internet em background
            setVersionInfo(res)
            setIsResolvingDate(true)
            try {
              const onlineRes = await window.api.resolveDateVersionOnline(
                game.title,
                res.rawDate
              )
              if (isMounted && onlineRes) {
                setVersionInfo(onlineRes)
              }
            } catch {
              // Mantém a data original se falhar a resolução online
            } finally {
              if (isMounted) setIsResolvingDate(false)
            }
          } else {
            setVersionInfo(res)
          }
        } else {
          setVersionInfo(null)
        }
      } catch (err) {
        console.error('Erro ao detectar versão do jogo:', err)
      } finally {
        if (isMounted) setLoading(false)
      }
    }

    loadVersion()

    return () => {
      isMounted = false
    }
  }, [
    game?.app_name,
    game?.version,
    extInstallation?.id,
    extInstallation?.game.version,
    extInstallation?.game.sourceDate,
    extInstallation?.game.uploadDate,
    extInstallation?.installedAt
  ])

  if (loading && !versionInfo) {
    return (
      <div
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          padding: '4px 12px',
          borderRadius: '16px',
          background: 'rgba(0, 229, 255, 0.05)',
          border: '1px solid rgba(0, 229, 255, 0.2)',
          color: 'rgba(0, 229, 255, 0.6)',
          fontSize: '11px',
          fontWeight: '600'
        }}
      >
        <FontAwesomeIcon icon={faSpinner} spin style={{ fontSize: '10px' }} />
        <span>Identificando versão...</span>
      </div>
    )
  }

  const currentVer = versionInfo?.version || 'Sem Versão'
  const inlineSourceDate = extInstallation
    ? installedReleaseCandidate(extInstallation.game).sourceDate
    : undefined
  const inlineDate = inlineSourceDate
    ? formatSourceReleaseDate(inlineSourceDate)
    : ''
  const isPlaceholder = !versionInfo?.version

  const tooltipTitle = isPlaceholder
    ? 'Nenhuma versão registrada para monitoramento de atualizações.\n• Baixe ou atualize o jogo pela aba "Buscar Jogos" para ativar a verificação automática.'
    : `${versionInfo.details || 'Versão verificada pelo Ghost'}${
        isResolvingDate
          ? ' (Sincronizando com histórico de updates online...)'
          : ''
      }\n• Integridade protegida: a versão só é alterada através de atualização física ou migração de loja.`

  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '8px',
        flexWrap: inline ? 'nowrap' : 'wrap'
      }}
    >
      {extInstallation && !inline && (
        <SourceBadge
          name={extInstallation.game.providerName}
          icon={extInstallation.game.providerIcon}
        />
      )}
      <div
        title={tooltipTitle}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          padding: '4px 12px',
          borderRadius: '16px',
          background: isPlaceholder
            ? 'rgba(255, 255, 255, 0.04)'
            : 'rgba(0, 229, 255, 0.08)',
          border: isPlaceholder
            ? '1px dashed rgba(255, 255, 255, 0.2)'
            : '1px solid rgba(0, 229, 255, 0.35)',
          color: isPlaceholder ? '#888' : '#00ffff',
          boxShadow: isPlaceholder
            ? 'none'
            : '0 0 10px rgba(0, 229, 255, 0.12)',
          fontSize: '12px',
          fontWeight: '600',
          letterSpacing: '0.4px',
          cursor: 'default',
          transition: 'all 0.2s ease',
          userSelect: 'none',
          maxWidth: '260px',
          overflow: 'hidden',
          whiteSpace: 'nowrap',
          textOverflow: 'ellipsis'
        }}
        onMouseOver={(e) => {
          e.currentTarget.style.background = isPlaceholder
            ? 'rgba(255, 255, 255, 0.08)'
            : 'rgba(0, 229, 255, 0.14)'
          e.currentTarget.style.borderColor = isPlaceholder
            ? 'rgba(255, 255, 255, 0.4)'
            : 'rgba(0, 229, 255, 0.6)'
          e.currentTarget.style.boxShadow = isPlaceholder
            ? 'none'
            : '0 0 14px rgba(0, 229, 255, 0.25)'
        }}
        onMouseOut={(e) => {
          e.currentTarget.style.background = isPlaceholder
            ? 'rgba(255, 255, 255, 0.04)'
            : 'rgba(0, 229, 255, 0.08)'
          e.currentTarget.style.borderColor = isPlaceholder
            ? '1px dashed rgba(255, 255, 255, 0.2)'
            : '1px solid rgba(0, 229, 255, 0.35)'
          e.currentTarget.style.boxShadow = isPlaceholder
            ? 'none'
            : '0 0 10px rgba(0, 229, 255, 0.12)'
        }}
      >
        {isResolvingDate ? (
          <FontAwesomeIcon
            icon={faSpinner}
            spin
            style={{ fontSize: '11px', color: '#00ffff' }}
          />
        ) : (
          <FontAwesomeIcon
            icon={isPlaceholder ? faTag : faShieldAlt}
            style={{
              fontSize: '11px',
              color: isPlaceholder ? '#888' : '#00ffff'
            }}
          />
        )}
        {inline ? (
          <span style={{ whiteSpace: 'nowrap' }}>
            {currentVer}
            {inlineDate && (
              <span style={{ color: '#94a3b8', fontWeight: 500 }}>
                {' · '}
                {inlineDate}
              </span>
            )}
          </span>
        ) : (
          <InstalledReleaseLabel
            version={currentVer}
            sourceDate={
              extInstallation
                ? installedReleaseCandidate(extInstallation.game).sourceDate
                : undefined
            }
            disabled={
              checkingUpdate ||
              extState.jobs.some(
                (job) =>
                  job.installationId === extInstallation?.id &&
                  !['completed', 'cancelled', 'error'].includes(job.status)
              )
            }
            onSaveDate={async (sourceDate) => {
              const installation =
                extInstallation ||
                (await window.api.externalGamesGetOrCreateInstallation(
                  game.app_name,
                  game
                ))
              if (!installation)
                throw new Error(
                  'Não foi possível vincular a instalação do jogo.'
                )
              const result = await window.api.externalGamesSetReleaseDate(
                installation.id,
                sourceDate
              )
              if (!result.success)
                throw new Error(
                  result.error || 'Não foi possível salvar a data da release.'
                )
              setCheckError('')
            }}
          />
        )}
      </div>

      {extInstallation?.availableUpdate && (
        <button
          onClick={(e) => {
            e.stopPropagation()
            if (!extInstallation?.availableUpdate) return
            void openChooseDownloadModal({
              game: extInstallation.availableUpdate,
              title: extInstallation.game.title,
              version: extInstallation.availableUpdate.version,
              cover:
                (game as any)?.art_cover ||
                extInstallation.availableUpdate.coverUrl ||
                extInstallation.game.coverUrl,
              providerName:
                extInstallation.availableUpdate.providerName ||
                extInstallation.game.providerName,
              providerIcon:
                extInstallation.availableUpdate.providerIcon ||
                extInstallation.game.providerIcon,
              providerId:
                extInstallation.availableUpdate.providerId ||
                extInstallation.game.providerId,
              replaceInstallationId: extInstallation.id,
              targetDirectory: extInstallation.directory
            })
          }}
          disabled={updating}
          title={`Nova release ${extInstallation.availableUpdate.version || ''} · LAST UPDATE: ${formatSourceReleaseDate(extInstallation.availableUpdate.sourceDate || extInstallation.availableUpdate.uploadDate)} disponível via ${extInstallation.availableUpdate.providerName || extInstallation.game.providerName}!\nClique para escolher como baixar (Download Direto ou TorBox) e instalar na mesma pasta.`}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px 12px',
            borderRadius: '16px',
            background:
              'linear-gradient(135deg, rgba(255, 183, 3, 0.22), rgba(255, 107, 0, 0.32))',
            border: '1px solid #ffb703',
            boxShadow: '0 0 12px rgba(255, 183, 3, 0.35)',
            color: '#fff',
            fontSize: '11px',
            fontWeight: '700',
            cursor: updating ? 'wait' : 'pointer',
            transition: 'all 0.2s ease',
            userSelect: 'none'
          }}
          onMouseOver={(e) => {
            e.currentTarget.style.boxShadow = '0 0 18px rgba(255, 183, 3, 0.6)'
            e.currentTarget.style.transform = 'translateY(-1px)'
          }}
          onMouseOut={(e) => {
            e.currentTarget.style.boxShadow = '0 0 12px rgba(255, 183, 3, 0.35)'
            e.currentTarget.style.transform = 'translateY(0)'
          }}
        >
          <FontAwesomeIcon
            icon={updating ? faSpinner : faBolt}
            spin={updating}
            style={{ color: '#ffb703' }}
          />
          <span>
            {updating
              ? 'Iniciando...'
              : `Atualizar: ${
                  extInstallation.availableUpdate.version
                    ? extInstallation.availableUpdate.version
                        .toLowerCase()
                        .startsWith('v') ||
                      extInstallation.availableUpdate.version
                        .toLowerCase()
                        .startsWith('build')
                      ? extInstallation.availableUpdate.version
                      : `v${extInstallation.availableUpdate.version}`
                    : 'Nova Versão'
                }`}
          </span>
        </button>
      )}

      {!extInstallation?.availableUpdate && (
        <button
          onClick={async (e) => {
            e.stopPropagation()
            if (checkingUpdate) return
            setCheckingUpdate(true)
            setCheckError('')
            try {
              let targetId = extInstallation?.id
              if (!targetId) {
                // Autocria / vincula a instalação externa para o jogo sideload
                const created =
                  await window.api.externalGamesGetOrCreateInstallation(
                    game.app_name,
                    game
                  )
                if (created?.id) targetId = created.id
              }
              if (targetId) {
                const result = await window.api.externalGamesAction({
                  type: 'check-update',
                  installationId: targetId
                })
                if (result.error) setCheckError(result.error)
              } else {
                navigate(`/external-games?q=${encodeURIComponent(game.title)}`)
              }
            } catch (err) {
              setCheckError(
                'Não foi possível consultar a fonte. Tente novamente.'
              )
              console.error('Falha ao verificar update:', err)
            } finally {
              setCheckingUpdate(false)
            }
          }}
          disabled={checkingUpdate}
          title={
            extInstallation
              ? `Verificar se há nova versão em ${extInstallation.game.providerName}`
              : 'Verificar se há nova versão nas fontes comunitárias'
          }
          aria-label="Buscar update manualmente"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '5px',
            ...(circularCheckButton
              ? {
                  width: '30px',
                  height: '30px',
                  padding: 0,
                  borderRadius: '50%'
                }
              : { padding: '4px 10px', borderRadius: '16px' }),
            background: 'rgba(255, 255, 255, 0.05)',
            border: '1px solid rgba(255, 255, 255, 0.15)',
            color: '#94a3b8',
            fontSize: '11px',
            fontWeight: '600',
            cursor: checkingUpdate ? 'wait' : 'pointer',
            transition: 'all 0.2s ease'
          }}
          onMouseOver={(e) => {
            e.currentTarget.style.color = '#00ffff'
            e.currentTarget.style.borderColor = 'rgba(0, 229, 255, 0.4)'
          }}
          onMouseOut={(e) => {
            e.currentTarget.style.color = '#94a3b8'
            e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.15)'
          }}
        >
          <FontAwesomeIcon
            icon={checkingUpdate ? faSpinner : faSyncAlt}
            spin={checkingUpdate}
            style={{ fontSize: circularCheckButton ? '13px' : '10px' }}
          />
          {!circularCheckButton && (
            <span>{checkingUpdate ? 'Checando...' : 'Buscar Update'}</span>
          )}
        </button>
      )}
      {(checkError || extInstallation?.updateMessage) && (
        <span
          role="status"
          title={checkError || extInstallation?.updateMessage}
          style={{
            fontSize: '11px',
            maxWidth: inline ? '180px' : '320px',
            color: checkError ? '#f87171' : '#94a3b8',
            ...(inline
              ? {
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }
              : {})
          }}
        >
          {checkError || extInstallation?.updateMessage}
        </span>
      )}
    </div>
  )
}

/** Instalação externa (fonte/loja rastreada pelo Ghost) que corresponde a este jogo da Biblioteca. */
export function useMatchedExternalInstallation(game: GameInfo) {
  const { state: extState } = useExternalGames()
  return useMemo(() => {
    const gameAppName = String(game.app_name || '').toLowerCase()
    const gameTitle = String(game.title || '')
      .trim()
      .toLowerCase()
    const gameFolder = String(
      game.folder_name || game.install?.install_path || ''
    )
      .trim()
      .toLowerCase()
    const gameExe = String(game.install?.executable || '')
      .trim()
      .toLowerCase()

    return extState.installations?.find((i) => {
      if (!i) return false
      const instAppName = String(i.appName || '').toLowerCase()
      const instId = String(i.id || '').toLowerCase()

      // 1. Direct AppName or ID match
      if (
        gameAppName &&
        (instAppName === gameAppName || instId === gameAppName)
      )
        return true
      if (
        gameAppName &&
        instAppName &&
        (gameAppName.includes(instId) || instAppName.includes(gameAppName))
      )
        return true

      // 2. Folder / Directory match (critical for sideload/piratas where install_path is in folder_name)
      const instDir = String(i.directory || '')
        .trim()
        .toLowerCase()
      if (
        gameFolder &&
        instDir &&
        (gameFolder === instDir ||
          gameFolder.replace(/[/\\]+$/, '') === instDir.replace(/[/\\]+$/, ''))
      )
        return true

      // 3. Executable match
      const instExe = String(i.executable || '')
        .trim()
        .toLowerCase()
      if (gameExe && instExe && gameExe === instExe) return true

      // 4. Title match
      const instTitle = String(i.game?.title || '')
        .trim()
        .toLowerCase()
      if (
        gameTitle &&
        instTitle &&
        (gameTitle === instTitle ||
          gameTitle.replace(/[^a-z0-9]/g, '') ===
            instTitle.replace(/[^a-z0-9]/g, ''))
      )
        return true

      return false
    })
  }, [
    extState.installations,
    game.app_name,
    game.folder_name,
    game.install?.install_path,
    game.install?.executable,
    game.title
  ])
}
