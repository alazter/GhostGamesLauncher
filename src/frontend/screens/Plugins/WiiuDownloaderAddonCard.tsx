import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faCheckCircle,
  faDownload,
  faExclamationTriangle,
  faGamepad,
  faPowerOff,
  faRotate,
  faRotateLeft,
  faSearch,
  faShieldHalved
} from '@fortawesome/free-solid-svg-icons'
import { faGithub } from '@fortawesome/free-brands-svg-icons'
import type {
  WiiuDownloaderAddonAction,
  WiiuDownloaderAddonState
} from 'common/types/wiiuDownloaderAddon'

const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

const formatDate = (value?: string) => {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}

interface Props {
  externalState?: WiiuDownloaderAddonState | null
  onStateChange?: (next: WiiuDownloaderAddonState) => void
}

/** Addon oficial WiiUDownloader na página de Plugins: catálogo Wii U / NUS atrelado ao GitHub Xpl0itU/WiiUDownloader. */
export default function WiiuDownloaderAddonCard({
  externalState,
  onStateChange
}: Props) {
  const navigate = useNavigate()
  const [localState, setLocalState] = useState<WiiuDownloaderAddonState>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)

  const state = externalState || localState

  const applyState = (next: WiiuDownloaderAddonState) => {
    setLocalState(next)
    onStateChange?.(next)
  }

  useEffect(() => {
    let mounted = true
    void window.api
      .pluginsWiiuDownloaderAddonState?.()
      .then((initial) => {
        if (mounted && initial) applyState(initial)
      })
      .catch(() => undefined)
    // Confere a release publicada do Xpl0itU/WiiUDownloader ao abrir a página de Plugins.
    void window.api
      .pluginsWiiuDownloaderAddonAction?.({ type: 'check' })
      .then((res) => {
        if (mounted && res?.state) applyState(res.state)
      })
      .catch(() => undefined)
    return () => {
      mounted = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!state) return null

  const enabled = state.enabled

  const run = async (action: WiiuDownloaderAddonAction, done?: string) => {
    setBusy(true)
    setMessage('')
    setFailed(false)
    try {
      const res = await window.api.pluginsWiiuDownloaderAddonAction(action)
      if (res?.state) applyState(res.state)
      if (!res?.success && res?.error) {
        setFailed(true)
        setMessage(res.error)
      } else if (done) {
        setMessage(done)
      }
    } catch (error) {
      setFailed(true)
      setMessage(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      key="wiiudownloader-addon"
      className={`ghost-plugin-card ghost-engine-card ${enabled ? 'enabled' : 'disabled'}`}
    >
      <div className="ghost-plugin-card-header">
        <div
          className="ghost-plugin-icon-box"
          style={{
            background: 'rgba(0, 154, 199, 0.16)',
            borderColor: 'rgba(0, 154, 199, 0.5)',
            color: '#38bdf8'
          }}
        >
          <FontAwesomeIcon icon={faDownload} />
        </div>
        <div className="ghost-plugin-header-titles">
          <div className="ghost-plugin-title-row">
            <h3>WiiUDownloader · Catálogo Wii U</h3>
            {state.installed && (
              <span className="ghost-plugin-version">{state.installed}</span>
            )}
          </div>
          <span className="ghost-plugin-author">
            por Ghost · projeto do GitHub Xpl0itU/WiiUDownloader
          </span>
        </div>
        <span
          className={`ghost-badge-tier ${enabled ? 'verified' : ''}`}
          style={{ marginLeft: 'auto' }}
        >
          {enabled ? 'Ativo' : 'Desativado'}
        </span>
      </div>

      <div className="ghost-plugin-badges-row">
        <span className="ghost-badge-type type-game-source">
          <FontAwesomeIcon icon={faGamepad} />
          <span>Fonte de Jogos (Wii U)</span>
        </span>
        <span
          className="ghost-badge-tier verified"
          title="Projeto oficial open-source Xpl0itU/WiiUDownloader (GPL-3.0)"
        >
          <FontAwesomeIcon icon={faShieldHalved} /> GPL-3.0
        </span>
        {state.updateAvailable && state.latest && (
          <span
            className="ghost-badge-dev"
            style={{
              background: 'rgba(0, 255, 255, 0.16)',
              borderColor: '#00ffff',
              color: '#a5f3fc'
            }}
          >
            Atualização {state.latest} disponível
          </span>
        )}
      </div>

      <p className="ghost-plugin-description">
        Adiciona a biblioteca completa do <b>WiiUDownloader</b> à página Buscar
        Jogos: jogos, updates, DLCs e demos de Nintendo Wii U com busca rápida,
        download direto dos servidores Nintendo NUS e acompanhamento das
        releases oficiais no GitHub.
      </p>

      <div className="ghost-plugin-permissions">
        <span className="perm-label">Versões e Repositório Oficial:</span>
        <div className="perm-tags">
          <span className="perm-tag">
            📦 Sincronizado com:{' '}
            <b>{state.installed || 'ainda não sincronizado'}</b>
          </span>
          {state.latest && (
            <span
              className="perm-tag"
              title={
                state.publishedAt
                  ? `Publicada em ${formatDate(state.publishedAt)}`
                  : undefined
              }
            >
              🚀 Publicada no GitHub: <b>{state.latest}</b>
              {state.publishedAt && ` (${formatDate(state.publishedAt)})`}
            </span>
          )}
          {state.previous && (
            <span className="perm-tag">
              ⏪ Anterior: <b>{state.previous}</b>
            </span>
          )}
        </div>
      </div>

      <div className="ghost-plugin-permissions">
        <span className="perm-label">Situação:</span>
        <div className="perm-tags">
          <span className="perm-tag">
            🎮{' '}
            {state.totalTitles > 0
              ? `${state.totalTitles.toLocaleString('pt-BR')} títulos Wii U no catálogo`
              : 'Catálogo Wii U pronto para consulta'}
          </span>
          {state.gamesCount > 0 && (
            <span className="perm-tag">
              💿 {state.gamesCount.toLocaleString('pt-BR')} jogos ·{' '}
              {state.updatesCount.toLocaleString('pt-BR')} updates ·{' '}
              {state.dlcCount.toLocaleString('pt-BR')} DLCs
            </span>
          )}
          {state.checkedAt && (
            <span className="perm-tag">
              🔄 Consulta de {formatDate(state.checkedAt)}
            </span>
          )}
          <span className="perm-tag">
            {state.automatic
              ? '⚡ Atualização automática'
              : '⏸ Atualização manual'}
          </span>
        </div>
      </div>

      {(() => {
        const working = busy || Boolean(state.busy)
        const text = working
          ? 'Sincronizando com Xpl0itU/WiiUDownloader…'
          : message || state.message || ''
        if (!text) return null
        const warning =
          !working &&
          (failed ||
            Boolean(state.error) ||
            /falhou|falha|indisponível|erro/i.test(text))
        return (
          <p
            role="status"
            className={`ghost-engine-status-pill${working ? ' ghost-engine-busy-pill' : warning ? ' ghost-engine-warning-pill' : ''}`}
          >
            <FontAwesomeIcon
              icon={
                working
                  ? faRotate
                  : warning
                    ? faExclamationTriangle
                    : faCheckCircle
              }
              spin={working}
            />
            <span>{text}</span>
          </p>
        )
      })()}

      <div className="ghost-plugin-card-footer">
        {enabled && state.updateAvailable && state.latest && (
          <button
            className="ghost-btn-primary"
            disabled={busy}
            onClick={() => void run({ type: 'sync' })}
            style={{
              background: '#00ffff',
              color: '#041019',
              fontWeight: 800
            }}
          >
            <FontAwesomeIcon icon={faDownload} />
            <span>Instalar atualização {state.latest}</span>
          </button>
        )}
        <button
          className={enabled ? 'ghost-btn-secondary' : 'ghost-btn-primary'}
          disabled={busy}
          onClick={() =>
            void run(
              { type: 'toggle', enabled: !enabled },
              enabled
                ? 'Addon WiiUDownloader desativado.'
                : 'Addon WiiUDownloader ativado.'
            )
          }
        >
          <FontAwesomeIcon icon={faPowerOff} />
          <span>{enabled ? 'Desativar' : 'Ativar'}</span>
        </button>
        {enabled && (
          <button
            className="ghost-btn-primary"
            onClick={() =>
              navigate(
                '/external-games?provider=com.ghost.wiiudownloader-source'
              )
            }
          >
            <FontAwesomeIcon icon={faSearch} />
            <span>Abrir na busca</span>
          </button>
        )}
        <button
          className="ghost-btn-secondary"
          disabled={busy || !enabled}
          onClick={() => void run({ type: 'check' })}
        >
          <FontAwesomeIcon icon={faRotate} spin={busy} />
          <span>Verificar atualizações</span>
        </button>
        {state.previous && (
          <button
            className="ghost-btn-secondary"
            disabled={busy}
            onClick={() => void run({ type: 'restore-previous' })}
          >
            <FontAwesomeIcon icon={faRotateLeft} />
            <span>Restaurar versão anterior ({state.previous})</span>
          </button>
        )}
        <button
          className="ghost-btn-secondary"
          onClick={() =>
            window.api.openExternalUrl(
              'https://github.com/Xpl0itU/WiiUDownloader'
            )
          }
          title="Abrir o projeto Xpl0itU/WiiUDownloader no GitHub pelo navegador"
        >
          <FontAwesomeIcon icon={faGithub} />
          <span>GitHub Oficial</span>
        </button>
      </div>
    </section>
  )
}
