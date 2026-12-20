import './index.css'

import React, { useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DMQueueElement, DownloadManagerState, GameInfo } from 'common/types'
import { UpdateComponent } from 'frontend/components/UI'
import ProgressHeader from './components/ProgressHeader'
import { downloadManagerStore } from 'frontend/helpers/electronStores'
import { DMQueue } from 'frontend/types'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faChevronDown,
  faChevronRight,
  faChevronLeft,
  faCheckCircle,
  faSyncAlt,
  faDownload
} from '@fortawesome/free-solid-svg-icons'
import DownloadManagerItem from './components/DownloadManagerItem'
import DownloadManagerSteamGridDB from './components/DownloadManagerSteamGridDB'
import ExternalActiveCard from './components/ExternalActiveCard'
import ExternalFinishedCard from './components/ExternalFinishedCard'
import ExternalQueueCard from './components/ExternalQueueCard'
import RecompDownloadCards, {
  RecompFinishedCard,
  useRecompDownloads
} from './components/RecompDownloads'
import type { RecompJob } from 'common/types/recomp'
import { useExternalGames } from 'frontend/screens/ExternalGames/shared'
import type { ExternalDownloadJob } from 'common/types/plugins'
import { hasHelp } from 'frontend/hooks/hasHelp'
import ContextProvider from 'frontend/state/ContextProvider'
import UpdateQueueCard, { runGameUpdate } from './components/UpdateQueueCard'

export default React.memo(function DownloadManager(): JSX.Element | null {
  const { t } = useTranslation()
  const [refreshing, setRefreshing] = useState(false)
  const [state, setState] = useState<DownloadManagerState>('idle')
  const [plannendElements, setPlannendElements] = useState<DMQueueElement[]>([])
  const [currentElement, setCurrentElement] = useState<DMQueueElement>()
  const [finishedElem, setFinishedElem] = useState<DMQueueElement[]>()
  const [autoUpdateGames, setAutoUpdateGames] = useState<boolean>(false)
  const [sgdbGame, setSgdbGame] = useState<GameInfo | null>(null)

  const [isCompletedCollapsed, setIsCompletedCollapsed] = useState<boolean>(
    () => {
      return localStorage.getItem('ghost_dm_completed_collapsed') === 'true'
    }
  )
  const [isOverflowQueueCollapsed, setIsOverflowQueueCollapsed] =
    useState<boolean>(() => {
      return (
        localStorage.getItem('ghost_dm_overflow_queue_collapsed') === 'true'
      )
    })

  // "Na fila" e "Aguardando" também recolhem (lembrado entre aberturas).
  const [isQueueCollapsed, setIsQueueCollapsed] = useState<boolean>(
    () => localStorage.getItem('ghost_dm_queue_collapsed') === 'true'
  )
  const [isWaitingCollapsed, setIsWaitingCollapsed] = useState<boolean>(
    () => localStorage.getItem('ghost_dm_waiting_collapsed') === 'true'
  )
  const toggleQueueCollapse = () => {
    setIsQueueCollapsed((prev) => {
      localStorage.setItem('ghost_dm_queue_collapsed', String(!prev))
      return !prev
    })
  }
  const toggleWaitingCollapse = () => {
    setIsWaitingCollapsed((prev) => {
      localStorage.setItem('ghost_dm_waiting_collapsed', String(!prev))
      return !prev
    })
  }

  const toggleCompletedCollapse = () => {
    setIsCompletedCollapsed((prev) => {
      const next = !prev
      localStorage.setItem('ghost_dm_completed_collapsed', String(next))
      return next
    })
  }

  const toggleOverflowQueueCollapse = () => {
    setIsOverflowQueueCollapsed((prev) => {
      const next = !prev
      localStorage.setItem('ghost_dm_overflow_queue_collapsed', String(next))
      return next
    })
  }

  useEffect(() => {
    window.api.requestAppSettings().then((settings) => {
      if (settings?.autoUpdateGames !== undefined) {
        setAutoUpdateGames(Boolean(settings.autoUpdateGames))
      }
    })
  }, [])

  const handleToggleAutoUpdate = async () => {
    const nextVal = !autoUpdateGames
    setAutoUpdateGames(nextVal)
    window.api.setSetting({
      appName: 'default',
      key: 'autoUpdateGames',
      value: nextVal
    })
    if (nextVal) {
      try {
        await window.api.checkGameUpdates()
      } catch (err) {
        console.error('Error checking updates on auto-update toggle:', err)
      }
    } else {
      window.api.clearAutoUpdates()
    }
  }

  hasHelp(
    'downloadManager',
    t('help.title.downloadManager', 'Download Manager'),
    <p>
      {t('help.content.downloadManager', 'Shows current and past downloads.')}
    </p>
  )

  useEffect(() => {
    setRefreshing(true)
    // Desempenho: a fila é consultada a cada 2s, mas só atualiza a tela quando algo mudou de verdade.
    // Antes cada consulta criava listas novas e redesenhava a página inteira (todos os cards) sem mudança.
    let lastQueueKey = ''
    let lastFinishedKey = ''
    const applyQueue = (
      elements: DMQueueElement[] | undefined,
      nextState: DownloadManagerState,
      finished?: DMQueueElement[]
    ) => {
      if (elements) {
        const key = `${nextState}|${JSON.stringify(elements)}`
        if (key !== lastQueueKey) {
          lastQueueKey = key
          if (nextState === 'idle') {
            setCurrentElement(undefined)
            setPlannendElements(elements)
          } else {
            setCurrentElement(elements[0] || undefined)
            setPlannendElements([...elements.slice(1)])
          }
          setState(nextState)
        }
      }
      if (finished) {
        const key = JSON.stringify(finished)
        if (key !== lastFinishedKey) {
          lastFinishedKey = key
          setFinishedElem(finished)
        }
      }
    }
    const updateQueue = () => {
      window.api
        .getDMQueueInformation()
        .then(({ elements, state, finished }: DMQueue) => {
          applyQueue(elements, state, finished)
          setRefreshing(false)
        })
    }

    updateQueue()

    const removeHandleDMQueueInformation = window.api.handleDMQueueInformation(
      (
        e: Electron.IpcRendererEvent,
        elements: DMQueueElement[],
        state: DownloadManagerState,
        finished?: DMQueueElement[]
      ) => {
        applyQueue(elements, state, finished)
      }
    )

    // Janela minimizada ou em segundo plano: não consulta (volta a consultar ao reaparecer).
    const pollTimer = setInterval(() => {
      if (!document.hidden) updateQueue()
    }, 2000)

    return () => {
      removeHandleDMQueueInformation()
      clearInterval(pollTimer)
    }
  }, [])

  const { state: externalState, refresh: refreshExternal } = useExternalGames()

  const activeExternalJobs = React.useMemo(() => {
    return externalState.jobs.filter((j) => {
      if (
        [
          'downloading',
          'extracting',
          'installing',
          'ready',
          'awaiting-file',
          'paused',
          'manual-wait',
          'error'
        ].includes(j.status)
      ) {
        return true
      }
      if (j.status === 'cancelled' && j.oldRemoved) {
        return true
      }
      return false
    })
  }, [externalState.jobs])

  // "Baixar mais tarde" fica na área Aguardando, separado de Baixando agora.
  const waitingExternalJobs = React.useMemo(
    () => activeExternalJobs.filter((j) => j.status === 'manual-wait'),
    [activeExternalJobs]
  )

  const activeExternalJobIds = React.useMemo(() => {
    return new Set(activeExternalJobs.map((j) => j.id))
  }, [activeExternalJobs])

  const queuedExternalJobs = React.useMemo(() => {
    return externalState.jobs.filter(
      (j) => j.status === 'queued' && !activeExternalJobIds.has(j.id)
    )
  }, [externalState.jobs, activeExternalJobIds])

  const completedExternalJobs = React.useMemo(() => {
    return externalState.jobs.filter((j) => j.status === 'completed')
  }, [externalState.jobs])

  const primaryActiveExternal =
    activeExternalJobs.find((j) => j.status === 'downloading') ||
    activeExternalJobs.find(
      (j) => j.status === 'extracting' || j.status === 'installing'
    ) ||
    activeExternalJobs[0]

  const totalExternalSpeed = activeExternalJobs.reduce(
    (acc, j) => acc + (j.speed || 0),
    0
  )
  const externalSpeedMB =
    totalExternalSpeed > 0
      ? Math.round((totalExternalSpeed / (1024 * 1024)) * 100) / 100
      : activeExternalJobs.some((j) => j.status === 'downloading')
        ? 0.01
        : undefined

  const hasExtractingOrInstalling = activeExternalJobs.some(
    (j) => j.status === 'extracting' || j.status === 'installing'
  )

  const externalDiskSpeedMB = hasExtractingOrInstalling
    ? 85
    : externalSpeedMB !== undefined
      ? Math.round(externalSpeedMB * 1.25 * 100) / 100
      : undefined

  const isExternalDuplicate = React.useCallback(
    (el: DMQueueElement | undefined | null) => {
      if (!el?.params?.appName) return false
      const appName = el.params.appName
      if (appName.startsWith('external-')) return true
      const allExt = [...activeExternalJobs, ...queuedExternalJobs]
      return allExt.some((j) => {
        if (j.id === appName || `external-${j.id}` === appName) return true
        if (
          j.installationId === appName ||
          `external-${j.installationId}` === appName
        ) {
          return true
        }
        if (
          j.game?.title &&
          el.params?.gameInfo?.title &&
          j.game.title.trim().toLowerCase() ===
            el.params.gameInfo.title.trim().toLowerCase()
        ) {
          return true
        }
        return false
      })
    },
    [activeExternalJobs, queuedExternalJobs]
  )

  const queueCards = React.useMemo(() => {
    const seen = new Set<string>()
    if (currentElement?.params?.appName) {
      seen.add(currentElement.params.appName)
    }
    return plannendElements.filter((el) => {
      const id = el?.params?.appName
      if (!id || seen.has(id)) return false
      if (isExternalDuplicate(el)) return false
      seen.add(id)
      return true
    })
  }, [plannendElements, currentElement?.params?.appName, isExternalDuplicate])

  useEffect(() => {
    window.api.getDMQueueInformation().then(({ finished }: DMQueue) => {
      setFinishedElem((previous) =>
        JSON.stringify(previous) === JSON.stringify(finished)
          ? previous
          : finished
      )
    })
  }, [queueCards.length, currentElement?.params?.appName])

  const handleClearList = () => {
    setFinishedElem([])
    downloadManagerStore.set('finished', [])
  }

  // Callbacks estáveis: os cards são memorizados e só redesenham quando os próprios dados mudam.
  const handleClearItem = React.useCallback((appName: string) => {
    setFinishedElem((previous) => {
      const filteredFinishedElem = previous?.filter(
        (e) => e.params.appName !== appName
      )
      downloadManagerStore.set(
        'finished',
        filteredFinishedElem ? filteredFinishedElem : []
      )
      return filteredFinishedElem
    })
  }, [])
  const openCoverPicker = React.useCallback(
    (game: GameInfo) => setSgdbGame(game),
    []
  )

  const doneElements = React.useMemo(
    () =>
      (finishedElem?.length &&
        [...finishedElem].sort((a, b) => {
          // Sort by endTime
          return (b.endTime || 0) - (a.endTime || 0)
        })) ||
      [],
    [finishedElem]
  )

  type UnifiedQueueItem =
    | { type: 'official'; id: string; el: DMQueueElement }
    | { type: 'external'; id: string; job: ExternalDownloadJob }
    | { type: 'update'; id: string; game: GameInfo }

  type UnifiedFinishedItem =
    | { type: 'official'; id: string; el: DMQueueElement; timestamp: number }
    | {
        type: 'external'
        id: string
        job: ExternalDownloadJob
        timestamp: number
      }
    | { type: 'recomp'; id: string; job: RecompJob; timestamp: number }

  // Recomps concluídos (instalação, atualização, reconfiguração) vão para Concluídos.
  const recomp = useRecompDownloads()

  // Atualizações pendentes (mesma detecção da Biblioteca: gameUpdates) entram em "Na fila".
  const { gameUpdates, epic, gog, amazon, zoom, steam, sideloadedLibrary } =
    useContext(ContextProvider)
  const [dismissedUpdates, setDismissedUpdates] = useState<string[]>(() => {
    try {
      return JSON.parse(
        localStorage.getItem('ghost_dm_dismissed_updates') || '[]'
      ) as string[]
    } catch {
      return []
    }
  })
  const saveDismissedUpdates = (next: string[]) => {
    localStorage.setItem('ghost_dm_dismissed_updates', JSON.stringify(next))
    setDismissedUpdates(next)
  }
  // Quem saiu da lista (X) volta quando surgir uma atualização nova depois desta.
  useEffect(() => {
    if (!gameUpdates) return
    const kept = dismissedUpdates.filter((a) => gameUpdates.includes(a))
    if (kept.length !== dismissedUpdates.length) saveDismissedUpdates(kept)
  }, [gameUpdates])
  const handleDismissUpdate = React.useCallback((appName: string) => {
    setDismissedUpdates((previous) => {
      if (previous.includes(appName)) return previous
      const next = [...previous, appName]
      localStorage.setItem('ghost_dm_dismissed_updates', JSON.stringify(next))
      return next
    })
  }, [])

  const pendingUpdateGames = React.useMemo(() => {
    if (!gameUpdates?.length) return []
    const busy = new Set<string>()
    if (currentElement?.params?.appName) busy.add(currentElement.params.appName)
    for (const el of plannendElements)
      if (el?.params?.appName) busy.add(el.params.appName)
    for (const job of [...activeExternalJobs, ...queuedExternalJobs]) {
      if (job.old?.appName) busy.add(job.old.appName)
      if (job.installationId) busy.add(`external-${job.installationId}`)
    }
    const busyRecomps = new Set(
      [...recomp.runningJobs, ...recomp.queuedJobs].map((job) => job.id)
    )
    const seen = new Set<string>()
    const all = [
      ...(sideloadedLibrary || []),
      ...(epic?.library || []),
      ...(gog?.library || []),
      ...(amazon?.library || []),
      ...(zoom?.library || []),
      ...(steam?.library || [])
    ]
    return all.filter((g) => {
      if (!g?.app_name || seen.has(g.app_name)) return false
      seen.add(g.app_name)
      if (!g.is_installed || !gameUpdates.includes(g.app_name)) return false
      // Lojas oficiais por conta (Xbox, EA, Ubisoft...) atualizam no launcher original.
      if (g.accountProvider) return false
      if (g.runner === 'sideload' && !g.install?.executable) return false
      if (dismissedUpdates.includes(g.app_name) || busy.has(g.app_name))
        return false
      const recompId = g.install?.recompId
      if (recompId && busyRecomps.has(recompId)) return false
      return true
    })
  }, [
    gameUpdates,
    sideloadedLibrary,
    epic?.library,
    gog?.library,
    amazon?.library,
    zoom?.library,
    steam?.library,
    dismissedUpdates,
    currentElement?.params?.appName,
    plannendElements,
    activeExternalJobs,
    queuedExternalJobs,
    recomp.runningJobs,
    recomp.queuedJobs
  ])

  const [updatingAll, setUpdatingAll] = useState(false)
  const handleUpdateAll = async () => {
    if (updatingAll) return
    setUpdatingAll(true)
    try {
      // Um por vez: jogos do Ghost abrem a escolha da fonte e o próximo espera ela fechar.
      for (const game of pendingUpdateGames) {
        try {
          await runGameUpdate(game)
        } catch (error) {
          console.error('Erro ao atualizar', game.title, error)
        }
      }
    } finally {
      setUpdatingAll(false)
    }
  }

  const [startingAllWaiting, setStartingAllWaiting] = useState(false)
  const handleStartAllWaiting = async () => {
    if (startingAllWaiting) return
    setStartingAllWaiting(true)
    try {
      for (const job of waitingExternalJobs) {
        try {
          await window.api.externalGamesAction({
            type: 'start-manual',
            jobId: job.id
          })
        } catch (error) {
          console.error('Erro ao iniciar download', job.game.title, error)
        }
      }
      await recomp.startAllWaiting()
      await refreshExternal()
    } finally {
      setStartingAllWaiting(false)
    }
  }

  const unifiedQueueItems: UnifiedQueueItem[] = React.useMemo(() => {
    const items: UnifiedQueueItem[] = []
    for (const el of queueCards) {
      if (!isExternalDuplicate(el)) {
        items.push({
          type: 'official',
          id: `official-${el.params.appName}`,
          el
        })
      }
    }
    for (const job of queuedExternalJobs) {
      items.push({
        type: 'external',
        id: `external-${job.id}`,
        job
      })
    }
    for (const game of pendingUpdateGames) {
      items.push({ type: 'update', id: `update-${game.app_name}`, game })
    }
    return items
  }, [queueCards, queuedExternalJobs, isExternalDuplicate, pendingUpdateGames])

  // "Na fila" é uma lista só (o antigo "Restante da fila" foi juntado aqui): rola dentro da coluna.

  const unifiedFinishedItems: UnifiedFinishedItem[] = React.useMemo(() => {
    const items: UnifiedFinishedItem[] = []
    for (const el of doneElements) {
      items.push({
        type: 'official',
        id: `official-${el.params.appName}`,
        el,
        timestamp: el.endTime || 0
      })
    }
    for (const job of completedExternalJobs) {
      items.push({
        type: 'external',
        id: `external-${job.id}`,
        job,
        timestamp: new Date(job.completedAt || job.createdAt).getTime() || 0
      })
    }
    for (const job of recomp.doneJobs) {
      items.push({
        type: 'recomp',
        id: `recomp-${job.id}`,
        job,
        timestamp: new Date(job.finishedAt || job.startedAt || 0).getTime() || 0
      })
    }
    return items.sort((a, b) => b.timestamp - a.timestamp)
  }, [doneElements, completedExternalJobs, recomp.doneJobs])

  const finishedTitle =
    unifiedFinishedItems.length === 1
      ? t('queue.label.finished_single', 'CONCLUÍDO')
      : t('queue.label.finished_plural', 'CONCLUÍDOS')

  type UnifiedActiveItem =
    | { type: 'official'; id: string; el: DMQueueElement }
    | { type: 'external'; id: string; job: ExternalDownloadJob }

  const unifiedActiveItems: UnifiedActiveItem[] = React.useMemo(() => {
    const items: UnifiedActiveItem[] = []

    if (currentElement && !isExternalDuplicate(currentElement)) {
      items.push({
        type: 'official',
        id: `official-${currentElement.params.appName}`,
        el: currentElement
      })
    }

    const statusPriority: Record<string, number> = {
      downloading: 1,
      extracting: 2,
      installing: 2,
      ready: 3,
      'awaiting-file': 4,
      paused: 5,
      'manual-wait': 6,
      error: 7,
      cancelled: 8
    }

    const sortedJobs = activeExternalJobs
      .filter((j) => j.status !== 'manual-wait')
      .sort((a, b) => {
        const pA = statusPriority[a.status] || 99
        const pB = statusPriority[b.status] || 99
        if (pA !== pB) return pA - pB
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      })

    for (const job of sortedJobs) {
      items.push({
        type: 'external',
        id: `external-${job.id}`,
        job
      })
    }

    return items
  }, [currentElement, activeExternalJobs, isExternalDuplicate])

  const isMultiActiveLayout = unifiedActiveItems.length + recomp.activeCount > 2

  const headerAppName = React.useMemo(() => {
    if (unifiedActiveItems.length === 0) return ''
    if (unifiedActiveItems.length === 1) {
      const it = unifiedActiveItems[0]
      return it.type === 'official' ? it.el.params.appName : it.job.game.title
    }
    const first = unifiedActiveItems[0]
    const firstTitle =
      first.type === 'official' ? first.el.params.appName : first.job.game.title
    return `${firstTitle} (+${unifiedActiveItems.length - 1})`
  }, [unifiedActiveItems])

  const hasActiveRunning =
    activeExternalJobs.some((j) =>
      ['downloading', 'extracting', 'installing', 'ready'].includes(j.status)
    ) ||
    Boolean(
      currentElement &&
      !isExternalDuplicate(currentElement) &&
      state !== 'paused' &&
      state !== 'idle'
    )

  const hasActivePaused =
    activeExternalJobs.length > 0 &&
    activeExternalJobs.every((j) => j.status === 'paused') &&
    (!currentElement ||
      isExternalDuplicate(currentElement) ||
      state === 'paused')

  const handleClearAllFinished = async () => {
    handleClearList()
    for (const job of completedExternalJobs) {
      await window.api.externalGamesAction({ type: 'dismiss', jobId: job.id })
    }
    for (const job of recomp.doneJobs) {
      recomp.setState(await window.api.recompDismissJob(job.id))
    }
    await refreshExternal()
  }

  const handleDismissExternalFinished = React.useCallback(
    async (jobId: string) => {
      await window.api.externalGamesAction({ type: 'dismiss', jobId })
      await refreshExternal()
    },
    [refreshExternal]
  )

  const handleCancelExternalQueue = handleDismissExternalFinished

  const renderActiveCards = () => {
    // Recomps (download, instalação, recompilação, "Precisa preparar" e falhas) também ficam em Baixando agora.
    const recompCards = (
      <RecompDownloadCards key="recomps" model={recomp} section="active" />
    )
    if (unifiedActiveItems.length === 0) {
      return recomp.activeCount ? (
        recompCards
      ) : (
        <DownloadManagerItem current={true} />
      )
    }
    return [
      recompCards,
      ...unifiedActiveItems.map((item) => {
        if (item.type === 'official') {
          return (
            <DownloadManagerItem
              key={item.id}
              element={item.el}
              current={true}
              state={state}
              onOpenCoverPicker={openCoverPicker}
            />
          )
        }
        return (
          <ExternalActiveCard
            key={item.id}
            job={item.job}
            onRefresh={refreshExternal}
          />
        )
      })
    ]
  }

  const renderQueueItem = (item: UnifiedQueueItem) => {
    if (item.type === 'update') {
      return (
        <UpdateQueueCard
          key={item.id}
          game={item.game}
          onDismiss={handleDismissUpdate}
        />
      )
    }
    if (item.type === 'official') {
      return (
        <DownloadManagerItem
          key={item.id}
          element={item.el}
          current={false}
          onOpenCoverPicker={openCoverPicker}
        />
      )
    }
    return (
      <ExternalQueueCard
        key={item.id}
        job={item.job}
        onCancel={handleCancelExternalQueue}
      />
    )
  }

  const renderFinishedItem = (item: UnifiedFinishedItem) => {
    if (item.type === 'official') {
      return (
        <DownloadManagerItem
          key={item.id}
          element={item.el}
          current={false}
          handleClearItem={handleClearItem}
          onOpenCoverPicker={openCoverPicker}
        />
      )
    }
    if (item.type === 'recomp') {
      return <RecompFinishedCard key={item.id} job={item.job} model={recomp} />
    }
    return (
      <ExternalFinishedCard
        key={item.id}
        job={item.job}
        installations={externalState.installations}
        onDismiss={handleDismissExternalFinished}
      />
    )
  }

  // Ações do cabeçalho de "Na fila": Atualizar todos (quando há atualização pendente) e Recolher.
  const renderQueueHeaderActions = (
    onCollapse: () => void,
    collapsed = false
  ) => (
    <div className="dmHeaderActions">
      {pendingUpdateGames.length > 0 && (
        <button
          type="button"
          className="dmCollapseHeaderBtn dmHeaderNeonBtn"
          disabled={updatingAll}
          onClick={() => void handleUpdateAll()}
          title={`Atualizar os ${pendingUpdateGames.length} jogo(s) e recomp(s) com atualização pendente`}
        >
          <FontAwesomeIcon icon={faSyncAlt} spin={updatingAll} />
          <span>{updatingAll ? 'Atualizando…' : 'Atualizar todos'}</span>
        </button>
      )}
      <button
        type="button"
        className="dmCollapseHeaderBtn"
        onClick={onCollapse}
        title={
          collapsed
            ? t('queue.label.expand_queue', 'Expandir Fila')
            : t('queue.label.collapse', 'Recolher')
        }
      >
        <FontAwesomeIcon icon={collapsed ? faChevronRight : faChevronDown} />
        <span>{collapsed ? 'Expandir' : 'Recolher'}</span>
      </button>
    </div>
  )

  const waitingTotal = recomp.waitingCount + waitingExternalJobs.length
  const canStartWaiting =
    waitingExternalJobs.length > 0 ||
    recomp.manualItems.length > 0 ||
    recomp.prepareCards.some((card) => Boolean(card.installed.rom))

  // Aguardando: o que espera o usuário mandar baixar/instalar (Baixar mais tarde, fila manual de recomps,
  // "Precisa preparar") e recomps esperando a vez. Separado de Baixando agora.
  // Fica na coluna da esquerda; só vai para a direita quando "Na fila" está vazia.
  const waitingOnRight = unifiedQueueItems.length === 0
  const renderWaitingSection = () => {
    if (!waitingTotal) return null
    return (
      <div className="downloadManagerWaitingSection">
        <div className="downloadManagerSectionHeader">
          <h5 className="downloadManagerSectionTitle">
            {t('queue.label.waiting', 'AGUARDANDO')} ({waitingTotal})
          </h5>
          <div className="dmHeaderActions">
            {canStartWaiting && (
              <button
                type="button"
                className="dmCollapseHeaderBtn dmHeaderNeonBtn"
                disabled={startingAllWaiting}
                onClick={() => void handleStartAllWaiting()}
                title="Iniciar o download e a instalação de todos os itens em espera"
              >
                <FontAwesomeIcon icon={faDownload} />
                <span>
                  {startingAllWaiting ? 'Iniciando…' : 'Baixar todos'}
                </span>
              </button>
            )}
            <button
              type="button"
              className="dmCollapseHeaderBtn"
              onClick={toggleWaitingCollapse}
              title={isWaitingCollapsed ? 'Expandir' : 'Recolher'}
            >
              <FontAwesomeIcon
                icon={isWaitingCollapsed ? faChevronRight : faChevronDown}
              />
              <span>{isWaitingCollapsed ? 'Expandir' : 'Recolher'}</span>
            </button>
          </div>
        </div>
        {!isWaitingCollapsed && (
          <div className="dmWaitingCardsList">
            <RecompDownloadCards model={recomp} section="waiting" />
            {waitingExternalJobs.map((job) => (
              <ExternalActiveCard
                key={`waiting-${job.id}`}
                job={job}
                onRefresh={refreshExternal}
              />
            ))}
          </div>
        )}
      </div>
    )
  }

  if (refreshing) {
    return <UpdateComponent />
  }

  if (sgdbGame) {
    return (
      <DownloadManagerSteamGridDB
        game={sgdbGame}
        onBack={() => setSgdbGame(null)}
      />
    )
  }

  return (
    <div className="downloadManagerPage">
      <div className="downloadManagerTopBar">
        <h4 className="downloadManagerTitle">
          {t('download-manager.title', 'Downloads')}
        </h4>
        <div className="downloadManagerAutoUpdateWrapper">
          <span className="downloadManagerAutoUpdateText">
            {t('download-manager.auto-update', 'Atualizações automáticas')}
          </span>
          <label
            className="premium-switch"
            title={t('setting.autoUpdateGames', 'Automatically update games')}
          >
            <input
              id="autoUpdateGamesToggle"
              type="checkbox"
              checked={autoUpdateGames}
              onChange={handleToggleAutoUpdate}
            />
            <span className="premium-slider" />
          </label>
        </div>
      </div>

      <ProgressHeader
        state={
          hasActiveRunning ? 'running' : hasActivePaused ? 'paused' : state
        }
        appName={headerAppName}
        runner={
          primaryActiveExternal
            ? 'sideload'
            : currentElement && !isExternalDuplicate(currentElement)
              ? (currentElement?.params?.runner ?? 'legendary')
              : 'sideload'
        }
        overrideDownloadSpeed={externalSpeedMB}
        overrideDiskSpeed={externalDiskSpeedMB}
      />

      {isMultiActiveLayout ? (
        /* MODO MULTI-ATIVO: Mais de 2 processos ativos em Baixando Agora */
        <div className="downloadManagerAdaptiveContainer">
          {/* Topo em Largura Total: Baixando Agora (> 2 ativos em grid de 2 colunas) */}
          <div className="dmMultiActiveTopSection">
            <div className="downloadManagerSectionHeader">
              <h5 className="downloadManagerSectionTitle">
                {t('queue.label.downloading_now', 'BAIXANDO AGORA')} (
                {unifiedActiveItems.length + recomp.activeCount})
              </h5>
            </div>
            <div className="dmActiveCardsGrid">{renderActiveCards()}</div>
          </div>

          {/* Linha Inferior: Concluídos na Esquerda em paralelo com Na Fila + Restante da Fila na Direita */}
          <div
            className={`downloadManagerBottomAdaptiveRow ${
              isCompletedCollapsed && isOverflowQueueCollapsed
                ? 'dmBothCollapsed'
                : isCompletedCollapsed
                  ? 'dmCompletedCollapsed'
                  : isOverflowQueueCollapsed
                    ? 'dmOverflowCollapsed'
                    : 'dmBothOpen'
            }`}
          >
            {/* Bloco Inferior Esquerdo: Aguardando (preferência) + Concluídos */}
            <div className="dmBottomSection dmBottomCompletedCol">
              {!waitingOnRight && renderWaitingSection()}
              {isCompletedCollapsed ? (
                <button
                  type="button"
                  className="dmCollapsedTab"
                  onClick={toggleCompletedCollapse}
                  title={t(
                    'queue.label.expand_completed',
                    'Expandir Concluídos'
                  )}
                >
                  <FontAwesomeIcon
                    icon={faChevronRight}
                    className="dmTabIcon"
                  />
                  <span className="dmTabLabel">
                    {finishedTitle} ({unifiedFinishedItems.length})
                  </span>
                  <span className="dmTabHint">
                    {t('queue.label.click_to_expand', 'Clique para expandir')}
                  </span>
                </button>
              ) : (
                <div className="dmBottomCardContainer">
                  <div className="downloadManagerSectionHeader">
                    <h5 className="downloadManagerSectionTitle">
                      {finishedTitle} ({unifiedFinishedItems.length})
                    </h5>
                    <div className="dmHeaderActions">
                      {!!unifiedFinishedItems.length && (
                        <button
                          type="button"
                          className="downloadManagerClearButton dmSmallClearBtn"
                          onClick={() => void handleClearAllFinished()}
                          title={t('queue.label.clear', 'Limpar Histórico')}
                        >
                          <span>{t('queue.label.clear', 'Limpar')}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="dmCollapseHeaderBtn"
                        onClick={toggleCompletedCollapse}
                        title={t('queue.label.collapse', 'Recolher')}
                      >
                        <FontAwesomeIcon icon={faChevronDown} />
                        <span>Recolher</span>
                      </button>
                    </div>
                  </div>

                  {unifiedFinishedItems.length > 0 ? (
                    <div
                      className={`downloadManagerFinishedGrid ${
                        isOverflowQueueCollapsed
                          ? 'dmGridFullWidth'
                          : 'dmGridHalfWidth'
                      }`}
                    >
                      {unifiedFinishedItems.map(renderFinishedItem)}
                    </div>
                  ) : (
                    <div className="dmEmptyCompletedCard">
                      <div className="dmEmptyCompletedIcon">
                        <FontAwesomeIcon icon={faCheckCircle} />
                      </div>
                      <div className="dmEmptyCompletedText">
                        <span className="dmEmptyCompletedTitle">
                          {t(
                            'queue.empty.finished_title',
                            'Nenhum download concluído ainda'
                          )}
                        </span>
                        <span className="dmEmptyCompletedSub">
                          {t(
                            'queue.empty.finished_sub',
                            'Os jogos finalizados aparecerão aqui com acesso rápido para jogar.'
                          )}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Bloco Inferior Direito: Na Fila (ou Aguardando, quando a fila está vazia) */}
            <div className="dmBottomSection dmBottomOverflowCol">
              {waitingOnRight && renderWaitingSection()}
              {waitingOnRight &&
              waitingTotal > 0 ? null : isOverflowQueueCollapsed ? (
                <button
                  type="button"
                  className="dmCollapsedTab"
                  onClick={toggleOverflowQueueCollapse}
                  title={t('queue.label.expand_queue', 'Expandir Fila')}
                >
                  <FontAwesomeIcon icon={faChevronLeft} className="dmTabIcon" />
                  <span className="dmTabLabel">
                    {t('queue.label.queued', 'NA FILA')} (
                    {unifiedQueueItems.length})
                  </span>
                  <span className="dmTabHint">
                    {t('queue.label.click_to_expand', 'Clique para expandir')}
                  </span>
                </button>
              ) : (
                <div className="dmBottomCardContainer dmQueueRightStack">
                  {/* Sub-bloco 1: Na Fila */}
                  <div
                    className="downloadManagerColumn"
                    style={{ width: '100%' }}
                  >
                    <div className="downloadManagerSectionHeader">
                      <h5 className="downloadManagerSectionTitle">
                        {t('queue.label.queued', 'NA FILA')} (
                        {unifiedQueueItems.length})
                      </h5>
                      {renderQueueHeaderActions(toggleOverflowQueueCollapse)}
                    </div>
                    <div className="downloadManagerQueueList">
                      {unifiedQueueItems.length > 0 ? (
                        unifiedQueueItems.map(renderQueueItem)
                      ) : (
                        <DownloadManagerItem current={false} />
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Layout Clássico (Na fila numa lista só) */
        <>
          <div className="downloadManagerSplitGrid">
            {/* Coluna Esquerda: Baixando Agora */}
            <div className="downloadManagerColumn">
              <div className="downloadManagerSectionHeader">
                <h5 className="downloadManagerSectionTitle">
                  {t('queue.label.downloading_now', 'BAIXANDO AGORA')} (
                  {unifiedActiveItems.length + recomp.activeCount})
                </h5>
              </div>
              <div className="downloadManagerActiveWrapper">
                {renderActiveCards()}
              </div>
              {!waitingOnRight && renderWaitingSection()}
            </div>

            {/* Coluna Direita: Na Fila (ou Aguardando, quando a fila está vazia) */}
            <div className="downloadManagerColumn">
              {waitingOnRight && renderWaitingSection()}
              {!(waitingOnRight && waitingTotal > 0) && (
                <>
                  <div className="downloadManagerSectionHeader">
                    <h5 className="downloadManagerSectionTitle">
                      {t('queue.label.queued', 'NA FILA')} (
                      {unifiedQueueItems.length})
                    </h5>
                    {renderQueueHeaderActions(
                      toggleQueueCollapse,
                      isQueueCollapsed
                    )}
                  </div>
                  {!isQueueCollapsed && (
                    <div className="downloadManagerQueueList">
                      {unifiedQueueItems.length > 0 ? (
                        unifiedQueueItems.map(renderQueueItem)
                      ) : (
                        <DownloadManagerItem current={false} />
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {!!unifiedFinishedItems?.length && (
            <div className="downloadManagerFinishedSection">
              <div className="downloadManagerSectionHeader">
                <h5 className="downloadManagerSectionTitle">
                  {finishedTitle} ({unifiedFinishedItems.length})
                </h5>
                <div className="dmHeaderActions">
                  <button
                    type="button"
                    className="downloadManagerClearButton"
                    onClick={() => void handleClearAllFinished()}
                    title={t('queue.label.clear', 'Limpar Histórico')}
                  >
                    <span>{t('queue.label.clear', 'Limpar Histórico')}</span>
                  </button>
                  <button
                    type="button"
                    className="dmCollapseHeaderBtn"
                    onClick={toggleCompletedCollapse}
                    title={
                      isCompletedCollapsed
                        ? t(
                            'queue.label.expand_completed',
                            'Expandir Concluídos'
                          )
                        : t('queue.label.collapse', 'Recolher')
                    }
                  >
                    <FontAwesomeIcon
                      icon={
                        isCompletedCollapsed ? faChevronRight : faChevronDown
                      }
                    />
                    <span>
                      {isCompletedCollapsed ? 'Expandir' : 'Recolher'}
                    </span>
                  </button>
                </div>
              </div>
              {!isCompletedCollapsed && (
                <div className="downloadManagerFinishedGrid">
                  {unifiedFinishedItems.map(renderFinishedItem)}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
})
