import '../DownloadManagerItem/index.css'
import '../ExternalActiveCard/index.css'
import './index.css'
import { useContext, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import ContextProvider from 'frontend/state/ContextProvider'
import useGlobalState from 'frontend/state/GlobalStateV2'
import { gameOverridesStore } from 'frontend/helpers/electronStores'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faCheckCircle,
  faClock,
  faCopy,
  faDownload,
  faExclamationTriangle,
  faFileExport,
  faFolderOpen,
  faList,
  faPlay,
  faRedo,
  faShieldAlt,
  faSyncAlt,
  faWrench
} from '@fortawesome/free-solid-svg-icons'
import type {
  RecompJob,
  RecompListItem,
  RecompManualItem,
  RecompState
} from 'common/types/recomp'
import CachedImage from 'frontend/components/UI/CachedImage'
import fallbackImage from 'frontend/assets/heroic_card.jpg'
import AutoScroll from 'frontend/screens/ExternalGames/Recomp/AutoScroll'
import RecompLogoCycle from 'frontend/screens/ExternalGames/Recomp/RecompLogoCycle'
import { recompLauncherUrl } from 'frontend/screens/ExternalGames/Recomp/recompLinks'
import { CardLinkButtons } from 'frontend/components/UI/CardLinkButtons'
import { resolveRecompOriginName } from 'frontend/screens/ExternalGames/Recomp/RecompPlatformLogo'
import { buildRecompDetailsRoute } from 'frontend/screens/ExternalGames/Recomp/RecompOriginBadge'
import { buildCompatibleRomInfo } from 'frontend/screens/ExternalGames/Recomp/romCompatibility'
import {
  NotesWindow,
  WarningSign
} from 'frontend/screens/ExternalGames/Recomp/NotesWindow'
import {
  contentSummary,
  needsContentAttention
} from 'frontend/screens/ExternalGames/Recomp/contentStatus'
import {
  recompJobBusy,
  recompPercent,
  recompProgressInfo,
  recompStepLabel,
  useTicker
} from 'frontend/helpers/recompProgress'
import {
  buildRecompFallbackGame,
  requestOpenGameInlineSettings,
  shouldIgnoreCardNavigationClick
} from 'frontend/helpers/openGameInlineSettings'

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

/**
 * Linha principal do erro no card (curta e legível desde o primeiro caractere).
 * Evita achatar 10 linhas de stdout/stack numa só frase que corta no meio do texto;
 * o log completo continua disponível no tooltip, em "Ver log" e no relatório exportado.
 */
function primaryErrorLine(error?: string): string {
  if (!error) return ''
  const lines = error
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (!lines.length) return ''
  const first = lines[0]
  if (
    /^A preparação parou com o código \d+\.?$/i.test(first) &&
    lines.length > 1
  ) {
    const meaningful = lines
      .slice(1)
      .reverse()
      .find(
        (line) =>
          !/^@@error\b/i.test(line) &&
          !/^\(\d+\s+romfs files/i.test(line) &&
          !/^title \d+:/i.test(line)
      )
    if (meaningful) return meaningful
  }
  return first
}

type StageState = 'done' | 'current' | 'pending' | 'failed' | 'skipped'

/** Uma linha que diz qual ROM o recomp aceita: jogo, console, versões/IDs e formatos (para o card). */
function compatibleRomLine(
  game: string,
  source: Partial<RecompListItem> | undefined
): string {
  if (!source) return ''
  const originName = resolveRecompOriginName(source.origin, source.originName)
  const compat = buildCompatibleRomInfo({
    game,
    romLabel: source.romLabel,
    needs: source.needs,
    romDumps: source.romDumps,
    romIds: source.romIds,
    romNupBuildIds: source.romNupBuildIds,
    romExtensions: source.romExtensions || [],
    romAcceptsFolder: Boolean(source.romAcceptsFolder),
    romFacts: source.romFacts,
    romCheckFile: source.romCheckFile,
    romVersions: source.romVersions,
    origin: source.origin,
    originName
  })
  return [`ROM compatível: ${game}${originName ? ` (${originName})` : ''}`]
    .concat(compat.details)
    .join(' · ')
}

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
  // Dados ao vivo (incluindo detecção da ROM atual) para os itens da fila manual.
  const [manualCatalogItems, setManualCatalogItems] = useState<
    Record<string, RecompListItem>
  >({})
  const [manualRefreshTick, setManualRefreshTick] = useState(0)
  // Recomp em espera ("Confirmar arquivos e instalar") fica parado: a ROM só é conferida quando o usuário pede
  // (Verificar ROM / Escolher ROM) ou ao clicar em Confirmar, que inicia a verificação e a instalação.
  // Sem isso pede-se só o que o catálogo já sabe (skipRomMatch), sem varrer a pasta de ROMs nem ler arquivos.
  const manualFullCheck = useRef(new Set<string>())
  const [manualChecked, setManualChecked] = useState<Record<string, true>>({})

  useEffect(() => {
    let alive = true
    window.api
      .recompGetState()
      .then((next) => alive && setState(next))
      .catch(() => undefined)
    // Desempenho: o backend reenvia o estado durante outros downloads; sem mudança real, a tela não redesenha.
    let lastKey = ''
    const stop = window.api.onRecompUpdated((_event, next) => {
      const key = JSON.stringify(next)
      if (key === lastKey) return
      lastKey = key
      setState(next)
    })
    return () => {
      alive = false
      stop()
    }
  }, [])

  const unpreparedIds = Object.values(state?.installed || {})
    .filter(
      (installed) => !installed.prepared || needsContentAttention(installed)
    )
    .map((installed) => installed.id)
    .join(',')
  useEffect(() => {
    if (!unpreparedIds) return
    window.api
      .recompList({ onlyInstalled: true, pageSize: 500 })
      .then((result) => setInstalledItems(result.items))
      .catch(() => undefined)
  }, [unpreparedIds])

  const manualEntries = Object.values(state?.manualQueue || {}).sort((a, b) =>
    (b.addedAt || '').localeCompare(a.addedAt || '')
  )
  const manualIdsKey = manualEntries
    .map((item) => `${item.id}:${state?.settings?.manualRoms?.[item.id] || ''}`)
    .join('|')
  // Fila lida por ref: cada atualização do estado (progresso de outros downloads a cada 2s) cria um objeto novo
  // e não deve disparar outra consulta para os recomps em espera.
  const manualQueueRef = useRef(state?.manualQueue)
  manualQueueRef.current = state?.manualQueue
  useEffect(() => {
    if (!manualIdsKey) {
      setManualCatalogItems({})
      return
    }
    let alive = true
    const queue = manualQueueRef.current || {}
    const ids = Object.keys(queue)
    const fullCheck = new Set(
      ids.filter((id) => manualFullCheck.current.has(id))
    )
    for (const id of fullCheck) manualFullCheck.current.delete(id)
    void Promise.all(
      ids.map(async (id) => {
        const manual = queue[id]
        const query = manual?.id || manual?.title || id
        try {
          const result = await window.api.recompList({
            query,
            page: 1,
            pageSize: 20,
            skipRomMatch: !fullCheck.has(id)
          })
          return result.items.find((entry) => entry.id === id)
        } catch {
          return undefined
        }
      })
    ).then((items) => {
      if (!alive) return
      setManualCatalogItems((previous) => {
        const map: Record<string, RecompListItem> = {}
        for (const item of items) {
          if (!item) continue
          // Consulta leve não traz ROM nova: mantém a última que o usuário mandou verificar.
          const keep =
            !fullCheck.has(item.id) && !item.rom
              ? previous[item.id]?.rom
              : undefined
          map[item.id] = keep ? { ...item, rom: keep } : item
        }
        return map
      })
      if (fullCheck.size)
        setManualChecked((previous) => {
          const next = { ...previous }
          for (const id of fullCheck) next[id] = true
          return next
        })
    })
    return () => {
      alive = false
    }
  }, [manualIdsKey, manualRefreshTick])

  // Recomp instalado que ainda não foi preparado (recompilado) e não tem nada rodando: card "Precisa preparar".
  // Também o recomp pronto com DLC/atualização faltando ou ainda não aplicada: mesmo card, mesma tag.
  const unprepared = Object.values(state?.installed || {}).filter(
    (installed) =>
      (!installed.prepared || needsContentAttention(installed)) &&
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
        cover: item?.cover || item?.hero,
        item
      }
    })
  const visibleJobs = jobs.filter(
    (job) =>
      !(
        job.status === 'done' &&
        prepareCards.some((card) => card.installed.id === job.id)
      )
  )
  // Concluídos saem de "Baixando agora" e vão para a área de Concluídos.
  const activeJobs = visibleJobs.filter((job) => job.status !== 'done')
  const doneJobs = visibleJobs.filter((job) => job.status === 'done')
  const manualItems: Array<{
    item: RecompManualItem
    live?: RecompListItem
    romChecked: boolean
  }> = manualEntries
    .filter((entry) => !activeJobs.some((job) => job.id === entry.id))
    .map((item) => ({
      item,
      live: manualCatalogItems[item.id],
      romChecked: Boolean(
        manualChecked[item.id] || manualCatalogItems[item.id]?.rom
      )
    }))
  // "Precisa preparar" que o usuário tirou da lista (X): volta se a versão instalada mudar.
  const [hiddenPrepare, setHiddenPrepare] = useState<Record<string, string>>(
    () => {
      try {
        return JSON.parse(
          localStorage.getItem('ghost_dm_hidden_prepare') || '{}'
        ) as Record<string, string>
      } catch {
        return {}
      }
    }
  )
  const hidePrepare = (id: string, version?: string) =>
    setHiddenPrepare((previous) => {
      const next = { ...previous, [id]: version || '' }
      localStorage.setItem('ghost_dm_hidden_prepare', JSON.stringify(next))
      return next
    })
  const shownPrepareCards = prepareCards.filter(
    (card) =>
      !(card.installed.id in hiddenPrepare) ||
      hiddenPrepare[card.installed.id] !== (card.installed.version || '')
  )
  // Aguardando: fila manual, "Precisa preparar" e recomps parados na fila esperando a vez.
  // Baixando agora: só o que está trabalhando (ou falhou e espera o usuário dispensar).
  const queuedJobs = activeJobs.filter((job) => job.status === 'queued')
  const runningJobs = activeJobs.filter((job) => job.status !== 'queued')
  const waitingCount =
    manualItems.length + shownPrepareCards.length + queuedJobs.length
  return {
    setState,
    installed: state?.installed || {},
    prepareCards: shownPrepareCards,
    manualItems,
    queuedJobs,
    runningJobs,
    hidePrepare,
    activeCount: runningJobs.length,
    waitingCount,
    /** "Baixar todos" da área Aguardando: confirma a fila manual e prepara os que já têm a ROM. */
    startAllWaiting: async (): Promise<string[]> => {
      const errors: string[] = []
      for (const { item } of manualItems) {
        try {
          setState(await window.api.recompStartManual(item.id))
        } catch (error) {
          errors.push(`${item.title}: ${String(error)}`)
        }
      }
      for (const card of shownPrepareCards) {
        if (!card.installed.rom) continue
        try {
          setState(await window.api.recompReapply(card.installed.id))
        } catch (error) {
          errors.push(`${card.title}: ${String(error)}`)
        }
      }
      return errors
    },
    /** Pedido do usuário (Verificar ROM / Escolher ROM): confere a ROM deste recomp uma vez. */
    refreshManualRoms: (id?: string) => {
      if (id) manualFullCheck.current.add(id)
      setManualRefreshTick((n) => n + 1)
    },
    visibleJobs: activeJobs,
    doneJobs,
    count: activeJobs.length + prepareCards.length + manualItems.length
  }
}

export type RecompDownloadsModel = ReturnType<typeof useRecompDownloads>

/** Nome e capa que o usuário deu ao recomp (os mesmos do card da Biblioteca). */
function useRecompDisplay(installedMap: RecompDownloadsModel['installed']) {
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
  return { nameOf, coverOf }
}

/** Card do recomp concluído na área de Concluídos, no mesmo formato dos outros concluídos. */
// Repositório do recomp por id: o catálogo é consultado uma vez por id e fica em memória.
const recompRepoCache = new Map<string, Promise<RecompListItem | undefined>>()
function lookupRecompEntry(id: string, title: string) {
  let pending = recompRepoCache.get(id)
  if (!pending) {
    pending = window.api
      .recompList({ query: title || id, page: 1, pageSize: 20 })
      .then((result) => result.items.find((entry) => entry.id === id))
      .catch(() => undefined)
    recompRepoCache.set(id, pending)
  }
  return pending
}

/** Canto inferior esquerdo dos cards de recomp: página no RecompLauncher, loja e repositório Git. */
function RecompCardLinks({
  id,
  title,
  entry,
  buttonClassName = 'dmActiveSelectArchiveBtn recompIconBtn'
}: {
  id: string
  title: string
  entry?: RecompListItem
  buttonClassName?: string
}) {
  const [found, setFound] = useState<RecompListItem | undefined>(entry)
  useEffect(() => {
    if (entry) {
      setFound(entry)
      return
    }
    let alive = true
    void lookupRecompEntry(id, title).then((item) => alive && setFound(item))
    return () => {
      alive = false
    }
  }, [id, title, entry])
  const repoUrl =
    found?.repoUrl || (found?.repo ? `https://github.com/${found.repo}` : '')
  return (
    <CardLinkButtons
      pageUrl={recompLauncherUrl(id)}
      storeName="RecompLauncher"
      storeUrl="https://recomplauncher.com/"
      repoUrl={repoUrl}
      repoHost={found?.host}
      repoHostName={found?.hostName}
      buttonClassName={buttonClassName}
    />
  )
}

export function RecompFinishedCard({
  job,
  model
}: {
  job: RecompJob
  model: RecompDownloadsModel
}) {
  const navigate = useNavigate()
  const { nameOf, coverOf } = useRecompDisplay(model.installed)
  const [busy, setBusy] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const title = nameOf(job.id, job.title)
  const cover = coverOf(job.id, job.cover) || fallbackImage
  const installed = model.installed[job.id]
  const appName = installed?.appName
  const kind = job.kind || (job.update ? 'update' : 'install')

  const openSettings = (e: React.MouseEvent) => {
    if (shouldIgnoreCardNavigationClick(e.target)) return
    requestOpenGameInlineSettings(
      {
        appName: appName || `recomp-${job.id}`,
        runner: 'sideload',
        recompId: job.id,
        title,
        fallbackGame: buildRecompFallbackGame({
          id: job.id,
          title,
          cover,
          version: job.version || installed?.version,
          appName,
          directory: installed?.directory,
          executable: installed?.executable,
          installed: Boolean(installed)
        }),
        allowTransient: true,
        fromDownloads: true
      },
      navigate
    )
  }

  const play = async () => {
    if (!appName) return setErrorMsg('Instalação não encontrada.')
    setBusy(true)
    setErrorMsg('')
    try {
      const result = await window.api.launch({ appName, runner: 'sideload' })
      if (result.status === 'error')
        setErrorMsg('Não foi possível iniciar o jogo.')
    } catch {
      setErrorMsg('Falha ao iniciar o jogo.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="dmFinishedCard dmExternalFinishedCard recompFinishedCard"
      onClick={openSettings}
      style={{ cursor: 'pointer' }}
      title={`Abrir configurações de ${title}`}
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
      <div className="dmFinishedCoverWrapper">
        <CachedImage
          src={cover}
          fallback={fallbackImage}
          alt={title}
          className="dmFinishedCoverImg"
        />
      </div>
      <div className="dmFinishedContent">
        <div className="dmFinishedTopRow">
          <span className="dmFinishedTitle" title={title}>
            <AutoScroll>{title}</AutoScroll>
          </span>
          <div
            role="button"
            tabIndex={0}
            className="dmExternalStoreLogoClickable"
            title={`Abrir detalhes de ${title} em Buscar Jogos`}
            onClick={(event) => {
              event.stopPropagation()
              navigate(buildRecompDetailsRoute(job.id, title))
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                event.stopPropagation()
                navigate(buildRecompDetailsRoute(job.id, title))
              }
            }}
            style={{ cursor: 'pointer', display: 'inline-flex' }}
          >
            <RecompLogoCycle size={34} recompId={job.id} />
          </div>
        </div>
        <div className="dmFinishedBottomRow">
          <div className="dmFinishedMetaCol">
            <AutoScroll className="dmFinishedTime">
              {errorMsg ? (
                <span style={{ color: '#ff4d6d' }}>{errorMsg}</span>
              ) : job.needsSetup ? (
                <span style={{ color: '#fbbf24' }}>{job.needsSetup}</span>
              ) : (
                [
                  KINDS[kind],
                  job.version ? `v${job.version.replace(/^v/i, '')}` : '',
                  time(job.finishedAt)
                ]
                  .filter(Boolean)
                  .join(' · ')
              )}
            </AutoScroll>
            {job.needsSetup ? (
              <span className="dmCompletedBadge dmNeedsSetupBadge">
                Falta montar o jogo
              </span>
            ) : (
              <span className="dmCompletedBadge">Concluído</span>
            )}
          </div>
          <div className="dmFinishedActions">
            <RecompCardLinks
              id={job.id}
              title={title}
              buttonClassName="ghostCardLinkRowBtn"
            />
            <button
              type="button"
              className="dmNeonCircleBtn dmNeonCancelBtn dmFinishedRemoveBtn"
              disabled={busy}
              title="Remover do Histórico"
              aria-label={`Remover ${title} do histórico`}
              onClick={() =>
                void window.api.recompDismissJob(job.id).then(model.setState)
              }
            >
              <NeonClose />
            </button>
            <button
              type="button"
              className="dmPlayBtn"
              disabled={busy || !appName}
              onClick={() => void play()}
              title="Jogar Agora"
            >
              <FontAwesomeIcon
                icon={faPlay}
                style={{ marginRight: '6px', fontSize: '11px' }}
              />
              <span>Jogar</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * Cards dos recomps dentro de "Baixando agora", no mesmo card das instalações do Ghost: download, instalação e
 * recompilação com as etapas e o %, o "Precisa preparar", e as falhas com o código, o log e o relatório.
 */
export default function RecompDownloadCards({
  model,
  section = 'all'
}: {
  model: RecompDownloadsModel
  /** active = Baixando agora, waiting = Aguardando, all = tudo junto (comportamento antigo). */
  section?: 'all' | 'active' | 'waiting'
}) {
  const navigate = useNavigate()
  const {
    setState,
    prepareCards,
    manualItems,
    refreshManualRoms,
    installed: installedMap
  } = model
  const showWaiting = section !== 'active'
  const visibleJobs =
    section === 'all'
      ? model.visibleJobs
      : section === 'active'
        ? model.runningJobs
        : model.queuedJobs
  const sectionCount =
    section === 'all'
      ? model.count
      : section === 'active'
        ? model.activeCount
        : model.waitingCount
  const { nameOf, coverOf } = useRecompDisplay(installedMap)

  const openRecompSettings = (
    e: React.MouseEvent,
    params: {
      id: string
      title: string
      cover?: string
      version?: string
      origin?: string
      originName?: string
      repoUrl?: string
    }
  ) => {
    if (shouldIgnoreCardNavigationClick(e.target)) return
    const installed = installedMap[params.id]
    requestOpenGameInlineSettings(
      {
        appName: installed?.appName || `recomp-${params.id}`,
        runner: 'sideload',
        recompId: params.id,
        title: params.title,
        fallbackGame: buildRecompFallbackGame({
          id: params.id,
          title: params.title,
          cover: params.cover,
          version: params.version || installed?.version,
          appName: installed?.appName,
          directory: installed?.directory,
          executable: installed?.executable,
          installed: Boolean(installed),
          origin: params.origin,
          originName: params.originName,
          repoUrl: params.repoUrl
        }),
        allowTransient: true,
        fromDownloads: true
      },
      navigate
    )
  }
  // Janela de mensagens (mesmo padrão dos cards da busca de recomps): qual card e quem abriu.
  const [notes, setNotes] = useState<{ key: string; anchor: HTMLElement }>()
  const notesAnchor = (key: string) =>
    notes?.key === key ? notes.anchor : null
  const toggleNotes = (key: string) => (anchor: HTMLElement) =>
    setNotes((open) => (open?.key === key ? undefined : { key, anchor }))
  const closeNotes = () => setNotes(undefined)
  const [notice, setNotice] = useState<string>()
  const [manualBusyId, setManualBusyId] = useState<string>()
  // Relógio do card: tempo na etapa e sinal de vida contam a cada segundo enquanto algum recomp trabalha.
  const now = useTicker(visibleJobs.some(recompJobBusy))
  if (!sectionCount) return null

  const cleanErr = (error: unknown) =>
    (error instanceof Error ? error.message : String(error)).replace(
      /^Error invoking remote method '[^']+': (Error: )?/,
      ''
    )

  const startManual = async (id: string) => {
    setManualBusyId(id)
    setNotice('')
    try {
      const next = await window.api.recompStartManual(id)
      setState(next)
    } catch (error) {
      setNotice(cleanErr(error))
    } finally {
      setManualBusyId(undefined)
    }
  }

  const chooseManualRom = async (id: string) => {
    setManualBusyId(id)
    setNotice('')
    try {
      const next = await window.api.recompSetRom(id)
      setState(next)
      refreshManualRoms(id)
    } catch (error) {
      setNotice(cleanErr(error))
    } finally {
      setManualBusyId(undefined)
    }
  }

  const rescanManualRoms = async (id: string) => {
    setManualBusyId(id)
    setNotice('')
    try {
      const next = await window.api.recompRescanRoms()
      setState(next)
      refreshManualRoms(id)
    } catch (error) {
      setNotice(cleanErr(error))
    } finally {
      setManualBusyId(undefined)
    }
  }

  const removeManual = async (id: string) => {
    setManualBusyId(id)
    setNotice('')
    try {
      const next = await window.api.recompRemoveManual(id)
      setState(next)
    } catch (error) {
      setNotice(cleanErr(error))
    } finally {
      setManualBusyId(undefined)
    }
  }

  const prepare = (id: string) =>
    window.api
      .recompReapply(id)
      .then(setState)
      .catch((error) => setNotice(cleanErr(error)))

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
      {(showWaiting ? manualItems : []).map(({ item, live, romChecked }) => {
        const displayTitle = nameOf(item.id, item.title)
        const cover = coverOf(item.id, item.cover) || fallbackImage
        const romSource = live || item
        const compat = buildCompatibleRomInfo({
          game: displayTitle,
          romLabel: romSource.romLabel,
          needs: romSource.needs,
          romDumps: romSource.romDumps,
          romIds: romSource.romIds,
          romNupBuildIds: romSource.romNupBuildIds,
          romExtensions: romSource.romExtensions || [],
          romAcceptsFolder: Boolean(romSource.romAcceptsFolder),
          romFacts: romSource.romFacts,
          romCheckFile: romSource.romCheckFile,
          romVersions: romSource.romVersions,
          origin: romSource.origin,
          originName: resolveRecompOriginName(
            romSource.origin,
            romSource.originName
          )
        })
        const romMatch = live?.rom
        const romFileName = romMatch?.path
          ? romMatch.path.split(/[\\/]/).pop()
          : ''
        const isBusy = manualBusyId === item.id
        const manualKey = `manual-${item.id}`
        // Pede ação: falta a ROM ou a ROM achada não conferiu.
        // Sem verificação pedida ainda, a ROM não é "faltando": só será conferida no Confirmar.
        const manualAttention = romChecked
          ? !romMatch || Boolean(romMatch.unverified)
          : false
        // Na fila esperando o projeto publicar a versão Windows (ex.: Tomodachi LTD Recomp).
        const waitingWindows = Boolean(live?.noWindowsBuild && !live.supported)
        return (
          <div
            key={`manual-${item.id}`}
            className="dmActiveCard dmExternalActiveCard recompDownloadCard recompManualCard"
            onClick={(event) =>
              openRecompSettings(event, {
                id: item.id,
                title: displayTitle,
                cover,
                version: item.version,
                origin: romSource.origin,
                originName: resolveRecompOriginName(
                  romSource.origin,
                  romSource.originName
                ),
                repoUrl: live?.repoUrl
              })
            }
            style={{ cursor: 'pointer' }}
            title={`Abrir configurações de ${displayTitle}`}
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
            <div className="dmActiveCoverWrapper">
              <CachedImage
                src={cover}
                fallback={fallbackImage}
                alt={displayTitle}
                className="dmActiveCoverImg"
              />
              {manualAttention && (
                <WarningSign onOpen={toggleNotes(manualKey)} />
              )}
            </div>
            <div className="dmActiveContent">
              <div className="dmActiveTopRow">
                <span
                  className="dmActiveTitle recompScrollTitle"
                  title={displayTitle}
                >
                  <AutoScroll>{displayTitle}</AutoScroll>
                </span>
                <div className="dmExternalBadgesRow">
                  <div
                    role="button"
                    tabIndex={0}
                    className="dmExternalStoreLogoClickable"
                    title={`Abrir detalhes de ${displayTitle} em Buscar Jogos`}
                    onClick={(event) => {
                      event.stopPropagation()
                      navigate(buildRecompDetailsRoute(item.id, displayTitle))
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        event.stopPropagation()
                        navigate(buildRecompDetailsRoute(item.id, displayTitle))
                      }
                    }}
                    style={{
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center'
                    }}
                  >
                    <RecompLogoCycle
                      size={34}
                      recompId={item.id}
                      origin={romSource.origin}
                      originName={romSource.originName}
                    />
                  </div>
                  <span className="dmActiveOperationBadge recompManualBadge">
                    <FontAwesomeIcon
                      icon={faClock}
                      style={{ marginRight: '6px', fontSize: '10px' }}
                    />
                    Fila manual
                  </span>
                </div>
              </div>

              <div className="dmActiveBottomRow">
                <div className="dmActiveProgressCol">
                  {/* Mesmo padrão dos outros cards de recomp: fonte · versão · estado, etapas e uma linha de texto. */}
                  <div className="dmActiveStatusRow">
                    <AutoScroll className="dmActiveStatusText recompScrollLine">
                      Fonte: RecompLauncher
                      {item.version
                        ? ` · v${item.version.replace(/^v/i, '')}`
                        : ''}
                      {' · '}
                      <span className="dmActiveStatusHighlight recompManualStatusHighlight">
                        {manualAttention
                          ? 'Aguardando a ROM'
                          : 'Aguardando confirmação'}
                      </span>
                    </AutoScroll>
                  </div>
                  <StageTrack
                    stages={[
                      { id: 'queued', state: 'current' },
                      { id: 'downloading', state: 'pending' },
                      { id: 'verifying', state: 'pending' },
                      { id: 'extracting', state: 'pending' },
                      { id: 'preparing', state: 'pending' },
                      { id: 'done', state: 'pending' }
                    ]}
                  />
                  <div className="dmActiveEtaRow">
                    <AutoScroll className="recompScrollLine">
                      {waitingWindows
                        ? `Aguardando a versão para Windows: o projeto ainda não publicou um programa pronto. Quando sair, o botão Instalar libera aqui.${romMatch ? ` ROM detectada: ${romFileName}.` : ''}`
                        : romMatch
                          ? `ROM detectada: ${romFileName}${romMatch.unverified ? ' (não conferida)' : ''} · clique em Confirmar para instalar.`
                          : romChecked
                            ? `Falta a ROM. ${compatibleRomLine(displayTitle, romSource)} · coloque-a na pasta de ROMs e clique em Verificar.`
                            : `Em espera, sem verificar a ROM. ${compatibleRomLine(displayTitle, romSource)} · a ROM é conferida ao clicar em Confirmar (ou em Verificar).`}
                    </AutoScroll>
                  </div>
                </div>
              </div>

              <div className="dmActiveActionsRow">
                <div className="dmActiveActionsLeft recompActionsLeft">
                  <RecompCardLinks
                    id={item.id}
                    title={displayTitle}
                    entry={live}
                  />
                  <button
                    type="button"
                    className={`dmActiveSelectArchiveBtn recompIconBtn recompNotesBtn${notesAnchor(manualKey) ? ' open' : ''}${manualAttention ? ' alert' : ''}`}
                    title="Ver as mensagens deste recomp"
                    aria-label="Mensagens"
                    onClick={(event) =>
                      toggleNotes(manualKey)(event.currentTarget)
                    }
                  >
                    <FontAwesomeIcon icon={faList} />
                  </button>
                  <NotesWindow
                    anchor={notesAnchor(manualKey)}
                    cardSelector=".dmActiveCard"
                    title={displayTitle}
                    onClose={closeNotes}
                  >
                    <div className="recompManualRomNotice">
                      <div className="recompManualRomStatus">
                        {romMatch ? (
                          <span className="recompManualRomFound">
                            <FontAwesomeIcon icon={faCheckCircle} /> ROM
                            detectada: <strong>{romFileName}</strong>
                            {romMatch.unverified
                              ? ' (não conferida — confira a versão compatível abaixo)'
                              : ' (compatível)'}
                          </span>
                        ) : romChecked ? (
                          <span className="recompManualRomMissing">
                            <FontAwesomeIcon icon={faExclamationTriangle} />{' '}
                            Aguardando o arquivo da ROM compatível antes de
                            iniciar a instalação.
                          </span>
                        ) : (
                          <span className="recompManualRomStatus">
                            <FontAwesomeIcon icon={faClock} /> Em espera: a ROM
                            não é verificada em segundo plano. Ela é conferida
                            quando você clica em Confirmar arquivos e instalar
                            (ou em Verificar ROM).
                          </span>
                        )}
                      </div>
                      {(compat.description || compat.details.length > 0) && (
                        <div className="recompManualRomCompat">
                          <strong>ROM compatível:</strong>{' '}
                          {compat.description && (
                            <span>{compat.description}</span>
                          )}
                          {compat.details.length > 0 && (
                            <div className="recompManualRomDetails">
                              {compat.details.join(' · ')}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </NotesWindow>
                  <button
                    type="button"
                    className="dmActiveSelectArchiveBtn recompIconBtn"
                    disabled={isBusy}
                    onClick={() => void chooseManualRom(item.id)}
                    title="Escolher ROM: selecionar manualmente o arquivo ou pasta da ROM compatível"
                    aria-label="Escolher ROM"
                  >
                    <FontAwesomeIcon icon={faFolderOpen} />
                  </button>
                  <button
                    type="button"
                    className="dmActiveSelectArchiveBtn recompIconBtn"
                    disabled={isBusy}
                    onClick={() => void rescanManualRoms(item.id)}
                    title="Verificar ROM: reescanear a pasta de ROMs para detectar o arquivo recém-adicionado"
                    aria-label="Verificar ROM"
                  >
                    <FontAwesomeIcon icon={faSyncAlt} />
                  </button>
                  <button
                    type="button"
                    className="dmActiveSelectArchiveBtn dmResumeDownloadBtn"
                    disabled={isBusy || waitingWindows}
                    onClick={() => void startManual(item.id)}
                    title={
                      waitingWindows
                        ? 'Aguardando a versão para Windows do projeto'
                        : 'Confirmar que os arquivos necessários estão prontos e iniciar a instalação do recomp'
                    }
                  >
                    <FontAwesomeIcon
                      icon={faPlay}
                      style={{ marginRight: '6px' }}
                    />
                    <span className="recompBtnLabel">
                      Confirmar arquivos e instalar
                    </span>
                  </button>
                </div>
                <div className="dmActiveControls">
                  <button
                    type="button"
                    className="dmNeonCircleBtn dmNeonCancelBtn"
                    disabled={isBusy}
                    title="Remover da fila manual"
                    aria-label={`Remover ${displayTitle} da fila manual`}
                    onClick={() => void removeManual(item.id)}
                  >
                    <NeonClose />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      })}
      {(showWaiting ? prepareCards : [])
        .map((card) => ({
          ...card,
          title: nameOf(card.installed.id, card.title),
          cover: coverOf(card.installed.id, card.cover)
        }))
        .map(({ installed, title, cover, item: catalogItem }) => (
          <div
            key={`prepare-${installed.id}`}
            className="dmActiveCard dmExternalActiveCard recompDownloadCard needsPrepare"
            onClick={(event) =>
              openRecompSettings(event, {
                id: installed.id,
                title,
                cover,
                version: installed.version,
                origin: catalogItem?.origin,
                originName: resolveRecompOriginName(
                  catalogItem?.origin,
                  catalogItem?.originName
                ),
                repoUrl: catalogItem?.repoUrl
              })
            }
            style={{ cursor: 'pointer' }}
            title={`Abrir configurações de ${title}`}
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
              <WarningSign onOpen={toggleNotes(`prepare-${installed.id}`)} />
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
                    title={`Abrir detalhes de ${title} em Buscar Jogos`}
                    onClick={(event) => {
                      event.stopPropagation()
                      navigate(buildRecompDetailsRoute(installed.id, title))
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        event.stopPropagation()
                        navigate(buildRecompDetailsRoute(installed.id, title))
                      }
                    }}
                    style={{
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center'
                    }}
                  >
                    <RecompLogoCycle
                      size={34}
                      recompId={installed.id}
                      origin={catalogItem?.origin}
                      originName={catalogItem?.originName}
                    />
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
                      {installed.prepared
                        ? contentSummary(installed)
                        : installed.rom
                          ? `Falta recompilar o jogo com a sua ROM para poder jogar. ${compatibleRomLine(title, catalogItem)}`
                          : `Falta a ROM: escolha a ROM nas Configurações do jogo para concluir. ${compatibleRomLine(title, catalogItem)}`}
                    </AutoScroll>
                  </div>
                </div>
              </div>
              <div className="dmActiveActionsRow">
                <div className="dmActiveActionsLeft recompActionsLeft">
                  <RecompCardLinks
                    id={installed.id}
                    title={title}
                    entry={catalogItem}
                  />
                  <button
                    type="button"
                    className={`dmActiveSelectArchiveBtn recompIconBtn recompNotesBtn alert${notesAnchor(`prepare-${installed.id}`) ? ' open' : ''}`}
                    title="Ver as mensagens deste recomp"
                    aria-label="Mensagens"
                    onClick={(event) =>
                      toggleNotes(`prepare-${installed.id}`)(
                        event.currentTarget
                      )
                    }
                  >
                    <FontAwesomeIcon icon={faList} />
                  </button>
                  <NotesWindow
                    anchor={notesAnchor(`prepare-${installed.id}`)}
                    cardSelector=".dmActiveCard"
                    title={title}
                    onClose={closeNotes}
                  >
                    <div className="recompUnsupported">
                      {installed.rom
                        ? 'Instalado, mas falta preparar (recompilar) o jogo com a sua ROM para poder jogar. Clique em "Preparar agora".'
                        : 'Instalado, mas falta a ROM: escolha a ROM nas Configurações do jogo e depois clique em "Preparar agora".'}
                    </div>
                  </NotesWindow>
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
                <div className="dmActiveControls">
                  <button
                    type="button"
                    className="dmNeonCircleBtn dmNeonCancelBtn"
                    title="Remover da lista (o recomp continua instalado)"
                    aria-label={`Remover ${title} da lista`}
                    onClick={() =>
                      model.hidePrepare(installed.id, installed.version)
                    }
                  >
                    <NeonClose />
                  </button>
                </div>
              </div>
            </div>
          </div>
        ))}
      {visibleJobs.map((job) => {
        const jobTitle = nameOf(job.id, job.title)
        const busy = recompJobBusy(job)
        const percent = busy ? recompPercent(job) : undefined
        const info = recompProgressInfo(job, now)
        const kind = job.kind || (job.update ? 'update' : 'install')
        const operationClass = kind === 'install' ? 'install' : 'update'
        // Mesmo tamanho dos outros cards de "Baixando agora" (180px): erro e log abrem na janela de mensagens.
        const jobKey = `job-${job.id}`
        const jobAttention = job.status === 'error'
        const cover = coverOf(job.id, job.cover) || fallbackImage
        return (
          <div
            key={job.id}
            className={`dmActiveCard dmExternalActiveCard recompDownloadCard recompStatus-${job.status}`}
            onClick={(event) =>
              openRecompSettings(event, {
                id: job.id,
                title: jobTitle,
                cover,
                version: job.version
              })
            }
            style={{ cursor: 'pointer' }}
            title={`Abrir configurações de ${jobTitle}`}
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
              {jobAttention && <WarningSign onOpen={toggleNotes(jobKey)} />}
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
                    title={`Abrir detalhes de ${jobTitle} em Buscar Jogos`}
                    onClick={(event) => {
                      event.stopPropagation()
                      navigate(buildRecompDetailsRoute(job.id, jobTitle))
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        event.stopPropagation()
                        navigate(buildRecompDetailsRoute(job.id, jobTitle))
                      }
                    }}
                    style={{
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center'
                    }}
                  >
                    <RecompLogoCycle size={34} recompId={job.id} />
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
                        {recompStepLabel(job, PHASES)}
                      </span>
                      {job.position ? ` · #${job.position} na fila` : ''}
                      {job.status === 'error' && job.errorCode && (
                        <>
                          {' · '}
                          <code
                            className="recompErrorCodeInline"
                            title="Código do erro: cite este código ao pedir ajuda"
                          >
                            {job.errorCode}
                          </code>
                        </>
                      )}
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
                    {job.status === 'error' ? (
                      // Primeira linha clara do erro no card; o texto inteiro fica no tooltip, no log e no relatório.
                      <AutoScroll
                        className="recompScrollLine recompErrorLine"
                        title={job.error}
                      >
                        {primaryErrorLine(job.error)}
                      </AutoScroll>
                    ) : (
                      <>
                        {busy && job.status !== 'queued' && (
                          <span
                            className={`recompLiveDot${info.stalled ? ' stalled' : ''}`}
                            title={
                              info.stalled
                                ? `Sem sinal do trabalho ${info.stalled.replace(/^sem sinal /, '')}. Se continuar assim, confira o log.`
                                : 'Trabalhando agora'
                            }
                            aria-hidden
                          />
                        )}
                        <AutoScroll
                          className="recompScrollLine"
                          title={job.current}
                        >
                          {[
                            busy ? info.size : '',
                            busy ? info.speed : '',
                            busy ? info.eta : '',
                            job.message,
                            busy && job.current ? job.current : '',
                            busy
                              ? info.elapsed
                              : time(job.finishedAt || job.startedAt),
                            busy ? info.stalled : ''
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </AutoScroll>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="dmActiveActionsRow">
                <div className="dmActiveActionsLeft recompActionsLeft">
                  <RecompCardLinks id={job.id} title={jobTitle} />
                  {(jobAttention || (job.log?.length || 0) > 0) && (
                    <button
                      type="button"
                      className={`dmActiveSelectArchiveBtn recompIconBtn${jobAttention ? ' recompNotesBtn alert' : ''}${notesAnchor(jobKey) ? ' recompNotesBtn open' : ''}`}
                      title={jobAttention ? 'Ver o erro e o log' : 'Ver o log'}
                      aria-label="Mensagens e log"
                      onClick={(event) =>
                        toggleNotes(jobKey)(event.currentTarget)
                      }
                    >
                      <FontAwesomeIcon icon={faList} />
                    </button>
                  )}
                  <NotesWindow
                    anchor={notesAnchor(jobKey)}
                    cardSelector=".dmActiveCard"
                    title={jobTitle}
                    onClose={closeNotes}
                  >
                    {jobAttention && job.error && (
                      <div className="recompError small recompNotesErrorText">
                        {job.error}
                      </div>
                    )}
                    {(job.log?.length || 0) > 0 && (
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
                  </NotesWindow>
                  {!busy && (
                    <>
                      <button
                        type="button"
                        className="dmActiveSelectArchiveBtn recompIconBtn"
                        title="Exportar relatório"
                        aria-label="Exportar relatório"
                        onClick={() => void exportReport(job.id)}
                      >
                        <FontAwesomeIcon icon={faFileExport} />
                      </button>
                      <button
                        type="button"
                        className="dmActiveSelectArchiveBtn recompIconBtn"
                        title="Copiar relatório"
                        aria-label="Copiar relatório"
                        onClick={() => void copyReport(job.id)}
                      >
                        <FontAwesomeIcon icon={faCopy} />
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
                  {job.status === 'error' && job.hashCheck && (
                    <button
                      type="button"
                      className="dmActiveSelectArchiveBtn dmResumeDownloadBtn"
                      title={`O arquivo confere com o publicado no GitHub do projeto (SHA-256 ${job.hashCheck.sha256}), mas não com o catálogo do RecompLauncher. Só instala se você clicar.`}
                      onClick={() =>
                        window.api
                          .recompInstallAnyway(job.id)
                          .then(setState)
                          .catch((error) => setNotice(String(error)))
                      }
                    >
                      <FontAwesomeIcon
                        icon={faShieldAlt}
                        style={{ marginRight: '6px' }}
                      />
                      Instalar mesmo assim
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
