import { useEffect, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faCheckCircle,
  faDownload,
  faExclamationTriangle,
  faRotate,
  faRotateLeft,
  faServer,
  faShieldHalved,
  faWrench
} from '@fortawesome/free-solid-svg-icons'
import { faGithub } from '@fortawesome/free-brands-svg-icons'
import type {
  StoreRunnerAction,
  StoreRunnerId,
  StoreRunnersState,
  StoreRunnerStatus
} from 'common/types/storeRunners'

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

function sourceBadgeMeta(runner: StoreRunnerStatus): {
  label: string
  className: string
  title: string
} {
  if (runner.source === 'managed') {
    return {
      label: 'Atualizado',
      className: 'ghost-store-runner-origin managed',
      title: `Binário gerenciado pelo Ghost: ${runner.activePath}`
    }
  }
  if (runner.source === 'custom') {
    return {
      label: 'Personalizado',
      className: 'ghost-store-runner-origin custom',
      title: `Binário personalizado configurado nas Configurações: ${runner.activePath}`
    }
  }
  return {
    label: 'Empacotado',
    className: 'ghost-store-runner-origin bundled',
    title: `Binário padrão empacotado com o Ghost: ${runner.activePath}`
  }
}

interface Props {
  externalState?: StoreRunnersState | null
  onStateChange?: (next: StoreRunnersState) => void
}

/**
 * Gerenciador integrado dos 4 motores oficiais das lojas do Ghost:
 * GOGDL (GOG), Legendary (Epic), Nile (Amazon) e Comet (GOG Galaxy).
 */
export default function StoreRunnersCard({
  externalState,
  onStateChange
}: Props) {
  const [localState, setLocalState] = useState<StoreRunnersState>()
  const [busyAll, setBusyAll] = useState(false)
  const [busyRunner, setBusyRunner] = useState<StoreRunnerId | null>(null)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)

  const state = externalState || localState

  const applyState = (next: StoreRunnersState) => {
    setLocalState(next)
    onStateChange?.(next)
  }

  useEffect(() => {
    let mounted = true
    void window.api
      .pluginsStoreRunnersState?.()
      .then((initial) => {
        if (mounted && initial) applyState(initial)
      })
      .catch(() => undefined)
    return () => {
      mounted = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!state) return null

  const availableUpdates = state.runners.filter((r) => r.updateAvailable)
  const isAnyBusy =
    busyAll || busyRunner !== null || state.runners.some((r) => Boolean(r.busy))

  const runAction = async (
    action: StoreRunnerAction,
    doneMessage?: string,
    targetId?: StoreRunnerId
  ) => {
    if (targetId) {
      setBusyRunner(targetId)
    } else {
      setBusyAll(true)
    }
    setMessage('')
    setFailed(false)
    try {
      const res = await window.api.pluginsStoreRunnerAction(action)
      if (res?.state) applyState(res.state)
      if (!res?.success && res?.error) {
        setFailed(true)
        setMessage(res.error)
      } else if (doneMessage) {
        setMessage(doneMessage)
      }
    } catch (error) {
      setFailed(true)
      setMessage(errorText(error))
    } finally {
      setBusyAll(false)
      setBusyRunner(null)
    }
  }

  return (
    <section
      key="ghost-store-runners"
      className="ghost-plugin-card ghost-engine-card ghost-store-runners-card enabled"
    >
      <div className="ghost-plugin-card-header">
        <div
          className="ghost-plugin-icon-box"
          style={{
            background: 'rgba(16, 185, 129, 0.16)',
            borderColor: 'rgba(16, 185, 129, 0.45)',
            color: '#34d399'
          }}
        >
          <FontAwesomeIcon icon={faServer} />
        </div>

        <div className="ghost-plugin-header-titles">
          <div className="ghost-plugin-title-row">
            <h3>Motores Oficiais das Lojas (GOGDL, Legendary, Nile &amp; Comet)</h3>
            <span className="ghost-plugin-version">4 motores</span>
          </div>
          <span className="ghost-plugin-author">
            Núcleo nativo do Ghost · Atualizações oficiais do GitHub com validação
          </span>
        </div>

        <span
          className="ghost-badge-tier verified"
          style={{ marginLeft: 'auto' }}
        >
          {state.automatic ? 'Auto-update ativo' : 'Modo manual'}
        </span>
      </div>

      <div className="ghost-plugin-badges-row">
        <span className="ghost-badge-type type-utility">
          <FontAwesomeIcon icon={faWrench} />
          <span>Motores Nativos de Download</span>
        </span>
        <span
          className="ghost-badge-tier verified"
          title="Cada binário é validado via SHA-256 (quando disponível) e teste --version antes de ser ativado, preservando rollback instantâneo."
        >
          <FontAwesomeIcon icon={faShieldHalved} /> Verificação --version &amp;
          Rollback
        </span>
        {availableUpdates.length > 0 && (
          <span
            className="ghost-badge-dev"
            style={{
              background: 'rgba(0, 255, 255, 0.16)',
              borderColor: '#00ffff',
              color: '#a5f3fc'
            }}
          >
            {availableUpdates.length}{' '}
            {availableUpdates.length === 1
              ? 'atualização disponível'
              : 'atualizações disponíveis'}
          </span>
        )}
      </div>

      <p className="ghost-plugin-description">
        Mantém os 4 motores oficiais das lojas (<b>GOGDL</b>, <b>Legendary</b>,{' '}
        <b>Nile</b> e <b>Comet</b>) atualizados diretamente dos repositórios
        oficiais no GitHub dentro da linha <b>major</b> compatível, sem precisar
        aguardar uma nova versão do Ghost. Binários só são trocados quando não
        há download ativo da loja e após passar no teste <code>--version</code>.
      </p>

      <div className="ghost-store-runners-list">
        {state.runners.map((runner) => {
          const origin = sourceBadgeMeta(runner)
          const rowBusy = busyAll || busyRunner === runner.id || Boolean(runner.busy)
          const hasWarning =
            Boolean(runner.latestMajorBlocked) ||
            Boolean(
              runner.message &&
                /falh|erro|bloquead|andamento|indisponível/i.test(runner.message)
            )

          return (
            <div
              key={runner.id}
              className={`ghost-store-runner-item${runner.updateAvailable ? ' has-update' : ''}`}
            >
              <div className="ghost-store-runner-top">
                <div className="ghost-store-runner-name-group">
                  <strong>{runner.name}</strong>
                  <span className="ghost-store-runner-store">
                    {runner.storeLabel}
                  </span>
                </div>
                <span className={origin.className} title={origin.title}>
                  {origin.label}
                </span>
              </div>

              <div className="ghost-store-runner-versions">
                <span>
                  Em uso: <b>{runner.installedVersion}</b>
                </span>
                {runner.latestVersion && (
                  <span
                    className={
                      runner.updateAvailable
                        ? 'ghost-store-runner-latest available'
                        : runner.latestMajorBlocked
                          ? 'ghost-store-runner-latest blocked'
                          : 'ghost-store-runner-latest'
                    }
                    title={
                      runner.publishedAt
                        ? `Publicada em ${formatDate(runner.publishedAt)}`
                        : undefined
                    }
                  >
                    GitHub: <b>{runner.latestVersion}</b>
                  </span>
                )}
                {runner.source === 'managed' && (
                  <span className="ghost-store-runner-bundled">
                    Padrão: {runner.bundledVersion}
                  </span>
                )}
              </div>

              {runner.message && (
                <p
                  className={`ghost-store-runner-msg${hasWarning ? ' warning' : ''}`}
                >
                  {runner.message}
                </p>
              )}

              <div className="ghost-store-runner-actions">
                {runner.updateAvailable && runner.latestVersion && (
                  <button
                    className="ghost-btn-primary ghost-store-runner-btn"
                    disabled={isAnyBusy}
                    onClick={() =>
                      void runAction(
                        { type: 'update', id: runner.id },
                        `${runner.name} atualizado para ${runner.latestVersion} e verificado.`,
                        runner.id
                      )
                    }
                  >
                    <FontAwesomeIcon
                      icon={rowBusy ? faRotate : faDownload}
                      spin={rowBusy}
                    />
                    <span>Atualizar ({runner.latestVersion})</span>
                  </button>
                )}

                {runner.source === 'managed' && (
                  <button
                    className="ghost-btn-secondary ghost-store-runner-btn"
                    disabled={isAnyBusy}
                    onClick={() =>
                      void runAction(
                        { type: 'rollback', id: runner.id },
                        `${runner.name} restaurado para ${runner.previousVersion || runner.bundledVersion}.`,
                        runner.id
                      )
                    }
                    title="Voltar para a versão anterior ou empacotada"
                  >
                    <FontAwesomeIcon icon={faRotateLeft} />
                    <span>
                      Restaurar ({runner.previousVersion || runner.bundledVersion})
                    </span>
                  </button>
                )}

                <button
                  className="ghost-btn-secondary ghost-store-runner-btn"
                  disabled={isAnyBusy}
                  onClick={() =>
                    void runAction(
                      { type: 'check', id: runner.id },
                      undefined,
                      runner.id
                    )
                  }
                  title={`Verificar release oficial de ${runner.name} no GitHub`}
                >
                  <FontAwesomeIcon icon={faRotate} spin={rowBusy} />
                  <span>Verificar</span>
                </button>

                <button
                  className="ghost-btn-secondary ghost-store-runner-btn"
                  onClick={() =>
                    window.api.openExternalUrl(
                      runner.releaseUrl ||
                        `https://github.com/${runner.repository}/releases`
                    )
                  }
                  title={`Abrir ${runner.repository} no GitHub`}
                >
                  <FontAwesomeIcon icon={faGithub} />
                  <span>GitHub</span>
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {(isAnyBusy || message) && (
        <p
          role="status"
          className={`ghost-engine-status-pill${isAnyBusy ? ' ghost-engine-busy-pill' : failed ? ' ghost-engine-warning-pill' : ''}`}
        >
          <FontAwesomeIcon
            icon={
              isAnyBusy
                ? faRotate
                : failed
                  ? faExclamationTriangle
                  : faCheckCircle
            }
            spin={isAnyBusy}
          />
          <span>
            {isAnyBusy
              ? 'Consultando e verificando motores das lojas no GitHub…'
              : message}
          </span>
        </p>
      )}

      <div className="ghost-plugin-card-footer">
        {availableUpdates.length > 0 && (
          <button
            className="ghost-btn-primary"
            disabled={isAnyBusy}
            onClick={() =>
              void runAction(
                { type: 'update' },
                'Todos os motores compatíveis foram atualizados e verificados.'
              )
            }
            style={{
              background: '#00ffff',
              color: '#041019',
              fontWeight: 800
            }}
          >
            <FontAwesomeIcon icon={faDownload} />
            <span>Atualizar disponíveis ({availableUpdates.length})</span>
          </button>
        )}

        <button
          className="ghost-btn-secondary"
          disabled={isAnyBusy}
          onClick={() =>
            void runAction(
              { type: 'check' },
              'Verificação dos 4 motores concluída no GitHub.'
            )
          }
        >
          <FontAwesomeIcon icon={faRotate} spin={busyAll} />
          <span>Verificar todos</span>
        </button>

        <label
          className="ghost-engine-inline-toggle"
          style={{ marginLeft: 'auto' }}
        >
          <input
            type="checkbox"
            checked={Boolean(state.automatic)}
            disabled={isAnyBusy}
            onChange={(event) =>
              void runAction(
                { type: 'set-automatic', automatic: event.target.checked },
                event.target.checked
                  ? 'Atualização automática dos motores das lojas ativada.'
                  : 'Atualização automática dos motores das lojas desativada.'
              )
            }
          />
          <span>Atualizar automaticamente</span>
        </label>

        {state.checkedAt && (
          <span className="ghost-engine-checked-at">
            Última verificação: {formatDate(state.checkedAt)}
          </span>
        )}
      </div>
    </section>
  )
}
