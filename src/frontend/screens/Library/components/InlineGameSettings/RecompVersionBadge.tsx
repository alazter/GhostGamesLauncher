import { useCallback, useEffect, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faBolt,
  faShieldAlt,
  faSpinner,
  faSyncAlt
} from '@fortawesome/free-solid-svg-icons'
import type { GameInfo } from 'common/types'
import type { RecompVersionInfo } from 'common/types/recomp'
import RecompOriginBadge from 'frontend/screens/ExternalGames/Recomp/RecompOriginBadge'

const label = (version?: string, tag?: string) => {
  const value = version || tag || ''
  if (!value) return 'Sem versão'
  return /^\d/.test(value) ? `v${value}` : value
}

const day = (value?: string) => {
  if (!value) return ''
  const parsed = new Date(value.length === 10 ? `${value}T12:00:00` : value)
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleDateString('pt-BR')
}

const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

/**
 * Versão de um recomp na Biblioteca: a release instalada pelo Ghost e a mais recente do catálogo do
 * RecompLauncher (a mesma fonte do app). É desta comparação que sai o aviso de atualização pendente.
 */
export default function RecompVersionBadge({
  game,
  circularCheckButton = false,
  inline = false
}: {
  game: GameInfo
  circularCheckButton?: boolean
  /** Uma linha só (card Versão da aba Geral): sem a loja, versão e data lado a lado. */
  inline?: boolean
}) {
  const recompId =
    game.install?.recompId || game.app_name.replace(/^recomp-/, '')
  const [info, setInfo] = useState<RecompVersionInfo | null>()
  const [checking, setChecking] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)

  const load = useCallback(
    () =>
      window.api
        .recompVersionInfo(recompId)
        .then(setInfo)
        .catch(() => setInfo(null)),
    [recompId]
  )

  useEffect(() => {
    void load()
    // Qualquer mudança no Recomp (catálogo novo, instalação, atualização) relê a versão.
    return window.api.onRecompUpdated(() => void load())
  }, [load])

  const check = async () => {
    if (checking) return
    setChecking(true)
    setMessage('')
    setFailed(false)
    try {
      await window.api.recompRefreshCatalog()
      const next = await window.api.recompVersionInfo(recompId)
      setInfo(next)
      setMessage(
        next?.updateAvailable
          ? `Nova versão ${label(next.latestVersion, next.latestTag)} no RecompLauncher.`
          : 'Você já tem a versão mais recente do RecompLauncher.'
      )
    } catch (error) {
      setFailed(true)
      setMessage(errorText(error))
    } finally {
      setChecking(false)
    }
  }

  const update = async () => {
    setMessage('')
    setFailed(false)
    try {
      await window.api.recompInstall(recompId)
      setMessage('Atualização na fila. Acompanhe na página Downloads.')
    } catch (error) {
      setFailed(true)
      setMessage(errorText(error))
    }
  }

  const installed = info
    ? label(info.installedVersion, info.installedTag)
    : undefined
  const released = info?.installedReleasedAt
    ? day(info.installedReleasedAt)
    : undefined
  const title = info
    ? [
        `Versão instalada pelo Ghost: ${installed} (tag ${info.installedTag})`,
        released
          ? `Publicada em ${released}`
          : 'Data de publicação desta versão não está no catálogo',
        `Instalada em ${day(info.installedAt)}${info.updatedAt ? ` · atualizada em ${day(info.updatedAt)}` : ''}`,
        info.latestTag
          ? `Mais recente no RecompLauncher: ${label(info.latestVersion, info.latestTag)}${info.latestReleasedAt ? ` (${day(info.latestReleasedAt)})` : ''}`
          : 'Este recomp não está no catálogo atual do RecompLauncher',
        info.catalogUpdatedAt ? `Catálogo de ${day(info.catalogUpdatedAt)}` : ''
      ]
        .filter(Boolean)
        .join('\n')
    : ''

  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '8px',
        flexWrap: inline ? 'nowrap' : 'wrap'
      }}
    >
      {!inline && (
        <RecompOriginBadge
          recompId={recompId}
          title={info?.gameTitle || game.title}
        />
      )}
      <div
        title={title}
        style={{
          display: 'inline-flex',
          flexDirection: inline ? 'row' : 'column',
          alignItems: 'center',
          gap: inline ? '6px' : '2px',
          whiteSpace: 'nowrap',
          padding: '4px 12px',
          borderRadius: '16px',
          background: 'rgba(0, 229, 255, 0.08)',
          border: '1px solid rgba(0, 229, 255, 0.35)',
          color: '#00ffff',
          fontSize: '12px',
          fontWeight: 600,
          userSelect: 'none',
          cursor: 'default'
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <FontAwesomeIcon icon={faShieldAlt} style={{ fontSize: '10px' }} />
          {info === undefined ? 'Lendo versão…' : installed || 'Sem versão'}
        </span>
        {info && inline && (
          <span style={{ color: '#94a3b8', fontWeight: 500 }}>
            · {released || day(info.updatedAt || info.installedAt)}
          </span>
        )}
        {info && !inline && (
          <span style={{ fontSize: '9px', color: '#94a3b8' }}>
            {released
              ? `LAST UPDATE: ${released}`
              : `INSTALADO EM ${day(info.updatedAt || info.installedAt)}`}
          </span>
        )}
      </div>

      {info?.updating && (
        <span style={{ fontSize: '11px', color: '#7dd3fc' }}>
          <FontAwesomeIcon icon={faSpinner} spin /> Atualizando…
        </span>
      )}

      {info?.updateAvailable ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            void update()
          }}
          title={`Atualizar de ${installed} para ${label(info.latestVersion, info.latestTag)} (catálogo do RecompLauncher). Saves e configurações são mantidos.`}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px 12px',
            borderRadius: '16px',
            background:
              'linear-gradient(135deg, rgba(255, 183, 3, 0.22), rgba(255, 107, 0, 0.32))',
            border: '1px solid #ffb703',
            color: '#fff',
            fontSize: '11px',
            fontWeight: 700,
            cursor: 'pointer'
          }}
        >
          <FontAwesomeIcon icon={faBolt} style={{ color: '#ffb703' }} />
          Atualizar: {label(info.latestVersion, info.latestTag)}
        </button>
      ) : (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            void check()
          }}
          disabled={checking || info?.updating}
          aria-label="Buscar update no RecompLauncher"
          title="Consultar o catálogo do RecompLauncher agora"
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
            fontWeight: 600,
            cursor: checking ? 'wait' : 'pointer'
          }}
        >
          <FontAwesomeIcon
            icon={checking ? faSpinner : faSyncAlt}
            spin={checking}
            style={{ fontSize: circularCheckButton ? '13px' : '10px' }}
          />
          {!circularCheckButton && (
            <span>{checking ? 'Checando...' : 'Buscar Update'}</span>
          )}
        </button>
      )}

      {message && (
        <span
          role="status"
          title={message}
          style={{
            fontSize: '11px',
            maxWidth: inline ? '180px' : '320px',
            color: failed ? '#f87171' : '#94a3b8',
            ...(inline
              ? {
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }
              : {})
          }}
        >
          {message}
        </span>
      )}
    </div>
  )
}
