import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faCheckCircle,
  faDownload,
  faExclamationTriangle,
  faFolderOpen,
  faPowerOff,
  faRotate,
  faSearch,
  faShieldHalved
} from '@fortawesome/free-solid-svg-icons'
import { faGithub } from '@fortawesome/free-brands-svg-icons'
import type { RecompState } from 'common/types/recomp'
import RecompLogo from 'frontend/screens/ExternalGames/Recomp/RecompLogo'

const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const formatDate = (value?: string) => {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}

/** Addon oficial Recomp na página de Plugins: catálogo do RecompLauncher na busca do Ghost. */
export default function RecompAddonCard() {
  const navigate = useNavigate()
  const [state, setState] = useState<RecompState>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    void window.api.recompGetState().then(setState)
    // Confere a release publicada do RecompLauncher ao abrir a página de Plugins.
    void window.api.recompCheckUpstream().then(setState).catch(() => undefined)
    return window.api.onRecompUpdated((_event, next) => setState(next))
  }, [])

  if (!state) return null

  const enabled = state.settings.enabled
  const upstream = state.upstream
  const installedCount = Object.keys(state.installed).length
  const total = state.origins.reduce((sum, origin) => sum + origin.count, 0)
  const running = Object.values(state.jobs).filter((job) => !['done', 'error'].includes(job.status)).length

  const run = async (task: () => Promise<RecompState>, done?: string) => {
    setBusy(true)
    setMessage('')
    setFailed(false)
    try {
      setState(await task())
      if (done) setMessage(done)
    } catch (error) {
      setFailed(true)
      setMessage(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section key="recomp-addon" className={`ghost-plugin-card ghost-engine-card ${enabled ? 'enabled' : 'disabled'}`}>
      <div className="ghost-plugin-card-header">
        <div
          className="ghost-plugin-icon-box"
          style={{ background: 'rgba(0, 255, 255, 0.12)', borderColor: 'rgba(0, 255, 255, 0.45)', color: '#00ffff' }}
        >
          <RecompLogo size={26} />
        </div>
        <div className="ghost-plugin-header-titles">
          <div className="ghost-plugin-title-row">
            <h3>Recomp · Catálogo RecompLauncher</h3>
            {upstream.installed && <span className="ghost-plugin-version">{upstream.installed}</span>}
          </div>
          <span className="ghost-plugin-author">por Ghost · catálogo do GitHub elripalda/RecompLauncher</span>
        </div>
        <span className={`ghost-badge-tier ${enabled ? 'verified' : ''}`} style={{ marginLeft: 'auto' }}>
          {enabled ? 'Ativo' : 'Desativado'}
        </span>
      </div>

      <div className="ghost-plugin-badges-row">
        <span className="ghost-badge-type type-game-source">
          <RecompLogo size={13} />
          <span>Fonte de Jogos (Recomps)</span>
        </span>
        <span className="ghost-badge-tier verified" title="Catálogo público do RecompLauncher, GPL-3.0">
          <FontAwesomeIcon icon={faShieldHalved} /> GPL-3.0
        </span>
        {upstream.updateAvailable && (
          <span className="ghost-badge-dev" style={{ background: 'rgba(0, 255, 255, 0.16)', borderColor: '#00ffff', color: '#a5f3fc' }}>
            Atualização {upstream.latest} disponível
          </span>
        )}
      </div>

      <p className="ghost-plugin-description">
        Adiciona o segmento <b>Recomp</b> à página Buscar Jogos com o catálogo do RecompLauncher: ports nativos para PC de jogos
        de console. Instala cada recomp na sua pasta, associa a ROM da sua pasta de ROMs e acompanha as releases do
        RecompLauncher para atualizar sozinho.
      </p>

      <div className="ghost-plugin-permissions">
        <span className="perm-label">Versões e Repositório Oficial:</span>
        <div className="perm-tags">
          <span className="perm-tag">
            📦 Sincronizado com: <b>{upstream.installed || 'ainda não sincronizado'}</b>
          </span>
          {upstream.latest && (
            <span className="perm-tag" title={upstream.publishedAt ? `Publicada em ${formatDate(upstream.publishedAt)}` : undefined}>
              🚀 Publicada no GitHub: <b>{upstream.latest}</b>
              {upstream.publishedAt && ` (${formatDate(upstream.publishedAt)})`}
            </span>
          )}
          {upstream.previous && (
            <span className="perm-tag">
              ⏪ Anterior: <b>{upstream.previous}</b>
            </span>
          )}
        </div>
      </div>

      <div className="ghost-plugin-permissions">
        <span className="perm-label">Situação:</span>
        <div className="perm-tags">
          <span className="perm-tag">🎮 {total ? `${total} recomps no catálogo` : 'Catálogo ainda não baixado'}</span>
          {state.catalogCheckedAt && <span className="perm-tag">🔄 Catálogo de {formatDate(state.catalogCheckedAt)}</span>}
          <span className="perm-tag">📦 {installedCount} instalado(s)</span>
          <span className="perm-tag">{state.settings.autoUpdate ? '⚡ Atualização automática' : '⏸ Atualização manual'}</span>
          {running > 0 && <span className="perm-tag">⬇️ {running} em andamento</span>}
        </div>
      </div>

      <div className="ghost-plugin-permissions">
        <span className="perm-label">Pastas:</span>
        <div className="perm-tags">
          <span className="perm-tag" title={state.settings.installDirectory}>
            📁 Instalação: <b>{state.settings.installDirectory || 'definida na primeira instalação'}</b>
          </span>
          <span className="perm-tag" title={state.settings.romsDirectory}>
            💾 ROMs: <b>{state.settings.romsDirectory || 'definida na primeira instalação'}</b>
          </span>
        </div>
      </div>

      {(() => {
        const working = busy || upstream.busy
        const text = working ? 'Sincronizando com o RecompLauncher…' : message || upstream.message || (state.catalogError ? `Catálogo: ${state.catalogError}` : '') || state.catalogWarning || ''
        if (!text) return null
        const warning = !working && (failed || /falhou|falha|indisponível|erro/i.test(text))
        return (
          <p role="status" className={`ghost-engine-status-pill${working ? ' ghost-engine-busy-pill' : warning ? ' ghost-engine-warning-pill' : ''}`}>
            <FontAwesomeIcon icon={working ? faRotate : warning ? faExclamationTriangle : faCheckCircle} spin={working} />
            <span>{text}</span>
          </p>
        )
      })()}

      <div className="ghost-plugin-card-footer">
        {enabled && upstream.updateAvailable && (
          <button
            className="ghost-btn-primary"
            disabled={busy || upstream.busy}
            onClick={() => void run(window.api.recompSyncUpstream)}
            style={{ background: '#00ffff', color: '#041019', fontWeight: 800 }}
          >
            <FontAwesomeIcon icon={faDownload} />
            <span>Instalar atualização {upstream.latest}</span>
          </button>
        )}
        <button
          className={enabled ? 'ghost-btn-secondary' : 'ghost-btn-primary'}
          disabled={busy}
          onClick={() => void run(() => window.api.recompSaveSettings({ enabled: !enabled }), enabled ? 'Addon Recomp desativado.' : 'Addon Recomp ativado.')}
        >
          <FontAwesomeIcon icon={faPowerOff} />
          <span>{enabled ? 'Desativar' : 'Ativar'}</span>
        </button>
        {enabled && (
          <button className="ghost-btn-primary" onClick={() => navigate('/external-games?segment=recomp')}>
            <FontAwesomeIcon icon={faSearch} />
            <span>Abrir na busca</span>
          </button>
        )}
        <button
          className="ghost-btn-secondary"
          disabled={busy || !enabled}
          onClick={() => void run(window.api.recompCheckUpdates)}
        >
          <FontAwesomeIcon icon={faRotate} />
          <span>Verificar atualizações</span>
        </button>
        {state.configured && (
          <button className="ghost-btn-secondary" onClick={() => window.api.openFolder(state.settings.installDirectory)}>
            <FontAwesomeIcon icon={faFolderOpen} />
            <span>Pasta dos recomps</span>
          </button>
        )}
        <button
          className="ghost-btn-secondary"
          onClick={() => window.api.openExternalUrl('https://github.com/elripalda/RecompLauncher')}
          title="Abrir o projeto RecompLauncher no GitHub pelo navegador"
        >
          <FontAwesomeIcon icon={faGithub} />
          <span>GitHub Oficial</span>
        </button>
      </div>
    </section>
  )
}
