import '../DownloadManagerItem/index.css'
import '../ExternalActiveCard/index.css'
import './index.css'
import { useContext, useEffect, useState } from 'react'
import ContextProvider from 'frontend/state/ContextProvider'
import useGlobalState from 'frontend/state/GlobalStateV2'
import { gameOverridesStore } from 'frontend/helpers/electronStores'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faCopy,
  faDownload,
  faFileExport,
  faList,
  faRedo,
  faSyncAlt,
  faWrench
} from '@fortawesome/free-solid-svg-icons'
import type {
  RecompJob,
  RecompListItem,
  RecompState
} from 'common/types/recomp'
import CachedImage from 'frontend/components/UI/CachedImage'
import fallbackImage from 'frontend/assets/heroic_card.jpg'
import AutoScroll from 'frontend/screens/ExternalGames/Recomp/AutoScroll'
import RecompLogo from 'frontend/screens/ExternalGames/Recomp/RecompLogo'
import { recompLauncherUrl } from 'frontend/screens/ExternalGames/Recomp/RecompOriginBadge'

const PHASES: Record<RecompJob['status'], string> = {
  queued: 'Na fila',
  downloading: 'Baixando',
  verifying: 'Conferindo',
  extracting: 'Instalando',
  preparing: 'Recompilando',
  done: 'Concluído',
  error: 'Falhou'
}

const KINDS: Record<NonNullable<RecompJob['kind']>, string> = {
  install: 'Instalação',
  update: 'Atualização',
  rom: 'Reconfiguração com a ROM'
}

const time = (value?: string) =>
  value ? new Date(value).toLocaleString('pt-BR') : ''

const bytes = (value: number) =>
  value >= 1024 ** 3
    ? `${(value / 1024 ** 3).toFixed(2)} GB`
    : `${Math.round(value / 1024 ** 2)} MB`

type StageState = 'done' | 'current' | 'pending' | 'failed' | 'skipped'

const STAGE_LABELS: Record<string, string> = {
  queued: 'Fila',
  downloading: 'Download',
  verifying: 'Conferência',
  extracting: 'Instalação',
  preparing: 'Recompilação',
  done: 'Pronto'
}

/** Todas as etapas do recomp, com a atual em destaque (a reconfiguração pula download e instalação). */
function jobStages(job: RecompJob): Array<{ id: string; state: StageState }> {
  const order =
    job.kind === 'rom'
      ? ['queued', 'preparing', 'done']
      : [
          'queued',
          'downloading',
          'verifying',
          'extracting',
          'preparing',
          'done'
        ]
  const seen = new Set<string>((job.log || []).map((item) => item.status))
  seen.add(job.status)
  // Etapa em que parou: a última registrada antes do erro.
  const failedAt =
    job.status === 'error'
      ? [...(job.log || [])].reverse().find((item) => item.status !== 'error')
          ?.status || 'queued'
      : undefined
  const current = job.status === 'error' ? failedAt : job.status
  const currentIndex = order.indexOf(current || 'queued')
  return order.map((id, index) => {
    if (job.status === 'error' && id === failedAt)
      return { id, state: 'failed' as const }
    if (job.status === 'done')
      return {
        id,
        state:
          seen.has(id) || id === 'done' || id === 'queued' ? 'done' : 'skipped'
      }
    if (index < currentIndex)
      return {
        id,
        state: seen.has(id) || id === 'queued' ? 'done' : 'skipped'
      }
    if (index === currentIndex && job.status !== 'error')
      return { id, state: 'current' as const }
    return { id, state: 'pending' as const }
  })
}

function StageTrack({
  stages
}: {
  stages: Array<{ id: string; state: StageState }>
}) {
  return (
    <ol className="recompStages" aria-label="Etapas do recomp">
      {stages.map((stage) => (
        <li
          key={stage.id}
          className={`recompStage ${stage.state}`}
          title={`${STAGE_LABELS[stage.id]}: ${
            {
              done: 'concluída',
              current: 'em andamento',
              pending: 'a fazer',
              failed: 'falhou aqui',
              skipped: 'não foi necessária'
            }[stage.state]
          }`}
        >
          <i />
          <AutoScroll>{STAGE_LABELS[stage.id]}</AutoScroll>
        </li>
      ))}
    </ol>
  )
}

/** Mesmo botão circular neon dos cards do Ghost (cancelar / remover). */
const NeonClose = () => (
  <svg viewBox="0 0 38 38" className="dmNeonBtnSvg">
    <circle
      cx="19"
      cy="19"
      r="16.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
    />
    <line
      x1="13.5"
      y1="13.5"
      x2="24.5"
      y2="24.5"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
    />
    <line
      x1="24.5"
      y1="13.5"
      x2="13.5"
      y2="24.5"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
    />
  </svg>
)

/**
 * Recomps na página Downloads, no mesmo card das instalações do Ghost: download, instalação e recompilação
 * com %, e as falhas ficam aqui com o código único, o log das etapas e a exportação do relatório até o
 * usuário dispensar.
 */
/** Estado dos recomps para a página Downloads: os cards entram em "Baixando agora" e contam nela. */
export function useRecompDownloads() {
  const [state, setState] = useState<RecompState>()
  // Capa e nome dos recomps instalados (para os que ainda precisam de preparo).
  const [installedItems, setInstalledItems] = useState<RecompListItem[]>([])

  useEffect(() => {
    let alive = true
    window.api
      .recompGetState()
      .then((next) => alive && setState(next))
      .catch(() => undefined)
    const stop = window.api.onRecompUpdated((_event, next) => setState(next))
    return () => {
      alive = false
      stop()
    }
  }, [])

  const unpreparedIds = Object.values(state?.installed || {})
    .filter((installed) => !installed.prepared)
    .map((installed) => installed.id)
    .join(',')
  useEffect(() => {
    if (!unpreparedIds) return
    window.api
      .recompList({ onlyInstalled: true, pageSize: 500 })
      .then((result) => setInstalledItems(result.items))
      .catch(() => undefined)
  }, [unpreparedIds])

  // Recomp instalado que ainda não foi preparado (recompilado) e não tem nada rodando: card "Precisa preparar".
  const unprepared = Object.values(state?.installed || {}).filter(
    (installed) =>
      !installed.prepared &&
      (!state?.jobs[installed.id] ||
        ['done', 'error'].includes(state.jobs[installed.id].status))
  )

  const jobs = Object.values(state?.jobs || {}).sort((a, b) => {
    const rank = (job: RecompJob) =>
      job.status === 'error' ? 0 : job.status === 'done' ? 2 : 1
    return (
      rank(a) - rank(b) ||
      (a.position ?? 99) - (b.position ?? 99) ||
      (b.startedAt || '').localeCompare(a.startedAt || '')
    )
  })
  const prepareCards = unprepared
    .filter((installed) => state?.jobs[installed.id]?.status !== 'error')
    .map((installed) => {
      const item = installedItems.find((entry) => entry.id === installed.id)
      return {
        installed,
        title: item?.name || installed.id,
        cover: item?.cover || item?.hero
      }
    })
  const visibleJobs = jobs.filter(
    (job) =>
      !(
        job.status === 'done' &&
        prepareCards.some((card) => card.installed.id === job.id)
      )
  )
  return {
    setState,
    installed: state?.installed || {},
    prepareCards,
    visibleJobs,
    count: visibleJobs.length + prepareCards.length
  }
}

export type RecompDownloadsModel = ReturnType<typeof useRecompDownloads>

/**
 * Cards dos recomps dentro de "Baixando agora", no mesmo card das instalações do Ghost: download, instalação e
 * recompilação com as etapas e o %, o "Precisa preparar", e as falhas com o código, o log e o relatório.
 */
export default function RecompDownloadCards({
  model
}: {
  model: RecompDownloadsModel
}) {
  const { setState, prepareCards, visibleJobs, installed: installedMap } = model
  const { sideloadedLibrary } = useContext(ContextProvider)
  const { gameOverrides } = useGlobalState.keys('gameOverrides')
  const overrideOf = (id: string) => {
    const appName = installedMap[id]?.appName || `recomp-${id}`
    const stored =
      (gameOverridesStore.get('overrides', {}) as Record<
        string,
        { title?: string; art_square?: string; art_cover?: string }
      >) || {}
    return {
      appName,
      override: { ...stored[appName], ...gameOverrides?.[appName] }
    }
  }
  /** Nome dado pelo usuário primeiro; o nome original do recomp só quando ele não deu nenhum. */
  const nameOf = (id: string, original: string) => {
    const { appName, override } = overrideOf(id)
    const library = sideloadedLibrary
      ?.find((game) => game.app_name === appName)
      ?.title?.trim()
    return override.title?.trim() || library || original
  }
  /** Capa escolhida pelo usuário (a mesma do card da Biblioteca), senão a do catálogo. */
  const coverOf = (id: string, original?: string) => {
    const { override } = overrideOf(id)
    return override.art_square || override.art_cover || original
  }
  const [openLog, setOpenLog] = useState<string>()
  const [notice, setNotice] = useState<string>()
  if (!model.count) return null

  const prepare = (id: string) =>
    window.api
      .recompReapply(id)
      .then(setState)
      .catch((error) => setNotice(String(error)))

  const exportReport = async (id: string) => {
    try {
      const path = await window.api.recompExportJobReport(id)
      if (path) setNotice(`Relatório salvo em ${path}`)
    } catch (error) {
      setNotice(String(error))
    }
  }
  const copyReport = async (id: string) => {
    try {
      await navigator.clipboard.writeText(await window.api.recompJobReport(id))
      setNotice('Relatório copiado.')
    } catch (error) {
      setNotice(String(error))
    }
  }

  return (
    <>
      {notice && (
        <p
          role="status"
          className="dmExternalNoticeBanner recompDownloadsNotice"
          onClick={() => setNotice('')}
        >
          {notice}
        </p>
      )}
      {prepareCards
        .map((card) => ({
          ...card,
          title: nameOf(card.installed.id, card.title),
          cover: coverOf(card.installed.id, card.cover)
        }))
        .map(({ installed, title, cover }) => (
          <div
            key={`prepare-${installed.id}`}
            className="dmActiveCard dmExternalActiveCard recompDownloadCard needsPrepare"
          >
            <div className="dmGlassBgContainer">
              <CachedImage
                src={cover || fallbackImage}
                fallback={fallbackImage}
                alt=""
                className="dmGlassBgImg"
              />
              <div className="dmGlassOverlay" />
            </div>
            <div className="dmActiveCoverWrapper">
              <CachedImage
                src={cover || fallbackImage}
                fallback={fallbackImage}
                alt={title}
                className="dmActiveCoverImg recompCoverBusy"
              />
            </div>
            <div className="dmActiveContent">
              <div className="dmActiveTopRow">
                <span className="dmActiveTitle recompScrollTitle" title={title}>
                  <AutoScroll>{title}</AutoScroll>
                </span>
                <div className="dmExternalBadgesRow">
                  <div
                    role="button"
                    tabIndex={0}
                    className="dmExternalStoreLogoClickable"
                    title={`Abrir ${title} no RecompLauncher`}
                    onClick={() =>
                      window.api.openExternalUrl(
                        recompLauncherUrl(installed.id)
                      )
                    }
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ')
                        window.api.openExternalUrl(
                          recompLauncherUrl(installed.id)
                        )
                    }}
                    style={{
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center'
                    }}
                  >
                    <RecompLogo size={34} />
                  </div>
                  <span className="dmActiveOperationBadge update">
                    <FontAwesomeIcon
                      icon={faWrench}
                      style={{ marginRight: '6px', fontSize: '10px' }}
                    />
                    Preparo
                  </span>
                </div>
              </div>
              <div className="dmActiveBottomRow">
                <div className="dmActiveProgressCol">
                  <div className="dmActiveStatusRow">
                    <AutoScroll className="dmActiveStatusText recompScrollLine">
                      Fonte: RecompLauncher · v
                      {installed.version.replace(/^v/i, '')} ·{' '}
                      <span className="dmActiveStatusHighlight recompNeedsPrepare">
                        Precisa preparar
                      </span>
                    </AutoScroll>
                  </div>
                  <StageTrack
                    stages={[
                      { id: 'queued', state: 'done' },
                      { id: 'downloading', state: 'done' },
                      { id: 'verifying', state: 'done' },
                      { id: 'extracting', state: 'done' },
                      { id: 'preparing', state: 'pending' },
                      { id: 'done', state: 'pending' }
                    ]}
                  />
                  <div className="dmActiveEtaRow">
                    <AutoScroll className="recompScrollLine">
                      {installed.rom
                        ? 'Falta recompilar o jogo com a sua ROM para poder jogar.'
                        : 'Falta a ROM: escolha a ROM nas Configurações do jogo para concluir.'}
                    </AutoScroll>
                  </div>
                </div>
              </div>
              <div className="dmActiveActionsRow">
                <div className="dmActiveActionsLeft recompActionsLeft">
                  <button
                    type="button"
                    className="dmActiveSelectArchiveBtn dmResumeDownloadBtn"
                    disabled={!installed.rom}
                    onClick={() => void prepare(installed.id)}
                  >
                    <FontAwesomeIcon
                      icon={faWrench}
                      style={{ marginRight: '6px' }}
                    />
                    Preparar agora
                  </button>
                </div>
              </div>
            </div>
          </div>
        ))}
      {visibleJobs.map((job) => {
        const jobTitle = nameOf(job.id, job.title)
        const busy = !['done', 'error'].includes(job.status)
        const percent =
          job.total > 0
            ? Math.min(100, Math.round((job.bytes / job.total) * 100))
            : undefined
        const kind = job.kind || (job.update ? 'update' : 'install')
        const operationClass = kind === 'install' ? 'install' : 'update'
        const expanded = job.status === 'error' || openLog === job.id
        const cover = coverOf(job.id, job.cover) || fallbackImage
        return (
          <div
            key={job.id}
            className={`dmActiveCard dmExternalActiveCard recompDownloadCard ${job.status}${expanded ? ' dmExternalExpanded' : ''}`}
          >
            <div className="dmGlassBgContainer">
              <CachedImage
                src={cover}
                fallback={fallbackImage}
                alt=""
                className="dmGlassBgImg"
              />
              <div className="dmGlassOverlay" />
            </div>

            {/* Capa cinza enquanto o recomp não está pronto. */}
            <div className="dmActiveCoverWrapper">
              <CachedImage
                src={cover}
                fallback={fallbackImage}
                alt={jobTitle}
                className={`dmActiveCoverImg${busy ? ' recompCoverBusy' : ''}`}
              />
            </div>

            <div className="dmActiveContent">
              <div className="dmActiveTopRow">
                <span
                  className="dmActiveTitle recompScrollTitle"
                  title={jobTitle}
                >
                  <AutoScroll>{jobTitle}</AutoScroll>
                </span>
                <div className="dmExternalBadgesRow">
                  <div
                    role="button"
                    tabIndex={0}
                    className="dmExternalStoreLogoClickable"
                    title={`Abrir ${jobTitle} no RecompLauncher`}
                    onClick={() =>
                      window.api.openExternalUrl(recompLauncherUrl(job.id))
                    }
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ')
                        window.api.openExternalUrl(recompLauncherUrl(job.id))
                    }}
                    style={{
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center'
                    }}
                  >
                    <RecompLogo size={34} />
                  </div>
                  <span className={`dmActiveOperationBadge ${operationClass}`}>
                    <FontAwesomeIcon
                      icon={
                        kind === 'rom'
                          ? faWrench
                          : kind === 'update'
                            ? faSyncAlt
                            : faDownload
                      }
                      style={{ marginRight: '6px', fontSize: '10px' }}
                    />
                    {KINDS[kind]}
                  </span>
                </div>
              </div>

              <div className="dmActiveBottomRow">
                <div className="dmActiveProgressCol">
                  <div className="dmActiveStatusRow">
                    <AutoScroll className="dmActiveStatusText recompScrollLine">
                      Fonte: RecompLauncher
                      {job.version
                        ? ` · v${job.version.replace(/^v/i, '')}`
                        : ''}{' '}
                      ·{' '}
                      <span className="dmActiveStatusHighlight">
                        {PHASES[job.status]}
                      </span>
                      {job.position ? ` · #${job.position} na fila` : ''}
                    </AutoScroll>
                    {busy && percent !== undefined && (
                      <span className="dmActiveProgressPercent">
                        {percent}%
                      </span>
                    )}
                  </div>

                  <StageTrack stages={jobStages(job)} />

                  {busy && (
                    <div className="dmProgressBarTrack">
                      <div
                        className={`dmProgressBarFill${percent === undefined ? ' dmMarqueeFill' : ''}`}
                        style={{
                          width: percent === undefined ? '100%' : `${percent}%`
                        }}
                      />
                    </div>
                  )}

                  <div className="dmActiveEtaRow">
                    <AutoScroll className="recompScrollLine">
                      {[
                        job.status === 'downloading' && job.total > 0
                          ? `${bytes(job.bytes)} / ${bytes(job.total)}`
                          : '',
                        job.status !== 'error' ? job.message : '',
                        time(job.finishedAt || job.startedAt)
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </AutoScroll>
                  </div>

                  {job.status === 'error' && (
                    <>
                      <AutoScroll
                        vertical
                        className="dmExternalNoticeText recompScrollError"
                        title={job.error}
                      >
                        {job.error}
                      </AutoScroll>
                      {job.errorCode && (
                        <p className="dmExternalNoticeBanner recompErrorCode">
                          Código do erro:{' '}
                          <code title="Cite este código ao pedir ajuda">
                            {job.errorCode}
                          </code>
                        </p>
                      )}
                    </>
                  )}

                  {openLog === job.id && (
                    <ol className="recompDownloadLog">
                      {(job.log || []).map((item, index) => (
                        <li key={`${item.at}-${index}`}>
                          <time>
                            {new Date(item.at).toLocaleTimeString('pt-BR')}
                          </time>
                          <span className={item.status}>
                            {PHASES[item.status]}
                          </span>
                          <span>{item.message}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </div>

              <div className="dmActiveActionsRow">
                <div className="dmActiveActionsLeft recompActionsLeft">
                  {(job.log?.length || 0) > 0 && (
                    <button
                      type="button"
                      className="dmActiveSelectArchiveBtn"
                      onClick={() =>
                        setOpenLog(openLog === job.id ? undefined : job.id)
                      }
                    >
                      <FontAwesomeIcon
                        icon={faList}
                        style={{ marginRight: '6px' }}
                      />
                      {openLog === job.id ? 'Ocultar log' : 'Ver log'}
                    </button>
                  )}
                  {!busy && (
                    <>
                      <button
                        type="button"
                        className="dmActiveSelectArchiveBtn"
                        onClick={() => void exportReport(job.id)}
                      >
                        <FontAwesomeIcon
                          icon={faFileExport}
                          style={{ marginRight: '6px' }}
                        />
                        Exportar relatório
                      </button>
                      <button
                        type="button"
                        className="dmActiveSelectArchiveBtn"
                        onClick={() => void copyReport(job.id)}
                      >
                        <FontAwesomeIcon
                          icon={faCopy}
                          style={{ marginRight: '6px' }}
                        />
                        Copiar
                      </button>
                    </>
                  )}
                  {job.status === 'error' && (
                    <button
                      type="button"
                      className="dmActiveSelectArchiveBtn dmResumeDownloadBtn"
                      onClick={() =>
                        (job.kind === 'rom'
                          ? window.api.recompReapply(job.id)
                          : window.api.recompInstall(job.id)
                        )
                          .then(setState)
                          .catch((error) => setNotice(String(error)))
                      }
                    >
                      <FontAwesomeIcon
                        icon={faRedo}
                        style={{ marginRight: '6px' }}
                      />
                      Tentar de novo
                    </button>
                  )}
                </div>
                <div className="dmActiveControls">
                  <button
                    type="button"
                    className="dmNeonCircleBtn dmNeonCancelBtn"
                    title={busy ? 'Cancelar' : 'Dispensar'}
                    aria-label={`${busy ? 'Cancelar' : 'Dispensar'} ${jobTitle}`}
                    onClick={() =>
                      (busy
                        ? window.api.recompCancel(job.id)
                        : window.api.recompDismissJob(job.id)
                      ).then(setState)
                    }
                  >
                    <NeonClose />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      })}
    </>
  )
}
