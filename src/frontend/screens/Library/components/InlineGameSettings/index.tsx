import React, {
  useState,
  useEffect,
  useContext,
  useRef,
  useMemo,
  useCallback
} from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faTimes,
  faGlobe,
  faShieldAlt,
  faTrashAlt,
  faExclamationTriangle,
  faFolderOpen,
  faHdd,
  faTag,
  faSyncAlt,
  faSpinner,
  faExternalLinkAlt,
  faStore,
  faRocket
} from '@fortawesome/free-solid-svg-icons'
import {
  faSteam,
  faApple,
  faLinux,
  faWindows
} from '@fortawesome/free-brands-svg-icons'
import fallbackImage from 'frontend/assets/heroic_card.jpg'
import { CircularProgress } from '@mui/material'
import { useTranslation, Trans } from 'react-i18next'
import { GameInfo, Runner } from 'common/types'
import {
  UpdateComponent,
  PathSelectionBox,
  InfoBox,
  SteamGridDBPicker,
  CachedImage
} from 'frontend/components/UI'
import useSettingsContext from 'frontend/hooks/useSettingsContext'
import SettingsContext from 'frontend/screens/Settings/SettingsContext'
import LauncherArgs from 'frontend/screens/Settings/components/LauncherArgs'
import BeforeLaunchScriptPath from 'frontend/screens/Settings/components/BeforeLaunchScriptPath'
import AfterLaunchScriptPath from 'frontend/screens/Settings/components/AfterLaunchScriptPath'
import EnvVariablesTable from 'frontend/screens/Settings/components/EnvVariablesTable'
import AlternativeExe from 'frontend/screens/Settings/components/AlternativeExe'
import { sideloadLibrary, configStore } from 'frontend/helpers/electronStores'
import {
  clearAvailabilityCache,
  markGameAsUnavailable
} from 'frontend/hooks/constants'
import { useRemovingGamesStore } from 'frontend/state/removingGamesStore'
import { notify } from 'frontend/helpers'
import { openGameFolder } from 'frontend/utils/pathUtils'

// Material Icons para as Ações do Jogo e Visibilidade
import {
  Image as ImageIcon,
  Shortcut as ShortcutIcon,
  Delete as DeleteIcon,
  FormatListBulleted as FormatListBulletedIcon,
  Folder as FolderIcon,
  Terminal as TerminalIcon,
  Title as TitleIcon,
  Security as SecurityIcon,
  DriveFileMove as DriveFileMoveIcon,
  LocalOffer as LocalOfferIcon
} from '@mui/icons-material'
import CoverTagDialog from 'frontend/components/UI/CoverTag/CoverTagDialog'
import { useCoverTag } from 'frontend/helpers/coverTags'
import { isGameNew } from 'frontend/helpers/newGamesTracker'

// Componentes Globais do Heroic
import ContextProvider from 'frontend/state/ContextProvider'
import useGlobalState from 'frontend/state/GlobalStateV2'
import UninstallModal from 'frontend/components/UI/UninstallModal'
import GameVersionBadge, {
  useMatchedExternalInstallation
} from './GameVersionBadge'
import InlineExternalStoreLogo from './InlineExternalStoreLogo'
import StoreLogos from 'frontend/components/UI/StoreLogos'
import RecompLogo from 'frontend/screens/ExternalGames/Recomp/RecompLogo'
import {
  buildRecompDetailsRoute,
  recompLauncherUrl
} from 'frontend/screens/ExternalGames/Recomp/RecompOriginBadge'
import GitPlatformIcon, {
  resolveGitPlatform
} from 'frontend/screens/ExternalGames/Recomp/GitPlatformIcon'
import RecompPlatformLogo, {
  resolveRecompOriginName
} from 'frontend/screens/ExternalGames/Recomp/RecompPlatformLogo'
import GameRomField from './GameRomField'
import GamepadExitShortcutSection from 'frontend/components/UI/GamepadExitShortcutSection'
import useGameDiskSize from 'frontend/hooks/useGameDiskSize'
import NeonIcon from 'frontend/components/UI/NeonIcon'
import SectionsOrganizer from './SectionsOrganizer'
import {
  LayoutSection,
  SettingsLayout,
  distributeSectionsColumnMajor,
  loadLayout,
  saveLayout
} from './settingsLayout'
import GhostShieldSaveManager from 'frontend/components/UI/GhostShieldSaveManager'
import MoveGameModal from './MoveGameModal'
import GameOriginDialog from './GameOriginDialog'
import {
  isPiratasLikeStore,
  useGameStoreAssignment
} from 'frontend/helpers/gameStoreOrigin'
import { isPirateOrNonOfficialGame } from 'frontend/helpers/customStoreFiltering'
import {
  collectCandidateInstallDirectories,
  resolveGameRootInstallDirectory,
  sanitizeInstallPathString
} from 'common/gameInstallDirectory'
import {
  MAX_GAME_TITLE_LENGTH,
  MAX_GAME_TITLE_LINES,
  sanitizeEditableGameTitle
} from 'common/gameTitleDisplay'

interface Props {
  game: GameInfo
  onClose: () => void
}

const syncFrontendStoreForSideload = (updatedGame: GameInfo) => {
  try {
    clearAvailabilityCache(updatedGame.app_name, updatedGame.runner)
    const games = sideloadLibrary.get('games', [])
    const idx = games.findIndex((g) => g.app_name === updatedGame.app_name)
    if (idx !== -1) {
      games[idx] = { ...games[idx], ...updatedGame }
    } else {
      games.push(updatedGame)
    }
    sideloadLibrary.set('games', games)
    setTimeout(() => {
      try {
        ;(configStore as any).set('backup.lastModified', Date.now())
      } catch {
        /* ignora erro ao marcar backup */
      }
    }, 0)

    if (updatedGame.title) {
      const prevOverrides = useGlobalState.getState().gameOverrides
      const currentOverride = prevOverrides[updatedGame.app_name] || {}
      const newCover =
        updatedGame.art_cover !== undefined
          ? updatedGame.art_cover
          : currentOverride.art_cover || ''
      const newSquare =
        updatedGame.art_square !== undefined
          ? updatedGame.art_square
          : currentOverride.art_square || ''
      const newTitle = updatedGame.title || currentOverride.title || ''
      const overrides = { ...prevOverrides }

      if (!newTitle && !newCover && !newSquare && !currentOverride.version) {
        delete overrides[updatedGame.app_name]
      } else {
        overrides[updatedGame.app_name] = {
          ...currentOverride,
          title: newTitle,
          art_cover: newCover,
          art_square: newSquare
        }
      }
      useGlobalState.getState().setGameOverrides(overrides)
    }
  } catch (err) {
    console.error('Error syncing frontend stores for sideload:', err)
  }
}

const syncFrontendStoreForOverride = (
  appName: string,
  title?: string,
  artCover?: string,
  artSquare?: string
) => {
  try {
    const prevOverrides = useGlobalState.getState().gameOverrides
    const currentOverride = prevOverrides[appName] || {}
    const targetCover =
      artCover !== undefined ? artCover : currentOverride.art_cover || ''
    const targetSquare =
      artSquare !== undefined ? artSquare : currentOverride.art_square || ''
    const targetTitle =
      title !== undefined ? title : currentOverride.title || ''
    const isManual =
      artCover !== undefined || artSquare !== undefined
        ? true
        : Boolean(currentOverride.is_manual)

    const overrides = { ...prevOverrides }
    if (
      !targetTitle &&
      !targetCover &&
      !targetSquare &&
      !currentOverride.art_background &&
      !currentOverride.version
    ) {
      delete overrides[appName]
    } else {
      overrides[appName] = {
        ...currentOverride,
        title: targetTitle,
        art_cover: targetCover,
        art_square: targetSquare,
        is_manual: isManual
      }
    }
    useGlobalState.getState().setGameOverrides(overrides)
  } catch (err) {
    console.error('Error syncing frontend overrides:', err)
  }
}

export default function InlineGameSettings({ game, onClose }: Props) {
  const { t, i18n } = useTranslation('gamepage')
  const { showDialogModal, refreshLibrary, gameUpdates } =
    useContext(ContextProvider)
  const { openGameCategoriesModal, gameOverrides } = useGlobalState.keys(
    'openGameCategoriesModal',
    'gameOverrides'
  )
  const gameOverride = gameOverrides[game.app_name]
  const coverTag = useCoverTag(game.app_name)
  const isPirateGame = useMemo(() => isPirateOrNonOfficialGame(game), [game])

  const gameList = useMemo(() => {
    return (window as any).heroicActiveLibrary || []
  }, [game])

  const currentIndex = useMemo(() => {
    if (!gameList.length) return -1
    return gameList.findIndex(
      (g: GameInfo) => g.app_name === game.app_name && g.runner === game.runner
    )
  }, [gameList, game.app_name, game.runner])

  const showNavArrows = gameList.length > 1 && currentIndex !== -1

  const handlePrevGame = useCallback(() => {
    if (!showNavArrows) return
    const prevIndex = (currentIndex - 1 + gameList.length) % gameList.length
    const targetGame = gameList[prevIndex]
    ;(window as any).heroicKeepInlineSettingsOpen = true
    window.dispatchEvent(
      new CustomEvent('heroicSelectGameInline', {
        detail: { gameInfo: targetGame }
      })
    )
  }, [showNavArrows, currentIndex, gameList])

  const handleNextGame = useCallback(() => {
    if (!showNavArrows) return
    const nextIndex = (currentIndex + 1) % gameList.length
    const targetGame = gameList[nextIndex]
    ;(window as any).heroicKeepInlineSettingsOpen = true
    window.dispatchEvent(
      new CustomEvent('heroicSelectGameInline', {
        detail: { gameInfo: targetGame }
      })
    )
  }, [showNavArrows, currentIndex, gameList])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT' ||
          activeEl.getAttribute('contenteditable') === 'true')
      ) {
        if (e.key === 'Escape') {
          ;(activeEl as HTMLElement).blur()
        }
        return
      }

      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      } else if (e.key === 'ArrowLeft') {
        handlePrevGame()
      } else if (e.key === 'ArrowRight') {
        handleNextGame()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handlePrevGame, handleNextGame, onClose])

  const [isEditingTitle, setIsEditingTitle] = useState(false)

  const [sideloadExe, setSideloadExe] = useState<string>(() => {
    return game.install?.executable || ''
  })

  useEffect(() => {
    setSideloadExe(game.install?.executable || '')
  }, [game])

  const [inlineSgdbTarget, setInlineSgdbTarget] = useState<
    'cover' | 'square' | null
  >(null)
  const [editCover, setEditCover] = useState('')
  const [editSquare, setEditSquare] = useState('')

  useEffect(() => {
    if (inlineSgdbTarget) {
      setEditCover(
        gameOverride?.art_cover !== undefined
          ? gameOverride.art_cover
          : game.overrides?.art_cover !== undefined
            ? game.overrides.art_cover
            : game.art_cover || ''
      )
      setEditSquare(
        gameOverride?.art_square !== undefined
          ? gameOverride.art_square
          : game.overrides?.art_square !== undefined
            ? game.overrides.art_square
            : game.art_square || ''
      )
    }
  }, [
    inlineSgdbTarget,
    game.art_cover,
    game.overrides?.art_cover,
    gameOverride?.art_cover,
    game.art_square,
    game.overrides?.art_square,
    gameOverride?.art_square
  ])

  useEffect(() => {
    const effCover =
      gameOverride?.art_cover !== undefined
        ? gameOverride.art_cover
        : game.overrides?.art_cover !== undefined
          ? game.overrides.art_cover
          : game.art_cover || ''
    const effSquare =
      gameOverride?.art_square !== undefined
        ? gameOverride.art_square
        : game.overrides?.art_square !== undefined
          ? game.overrides.art_square
          : game.art_square || ''

    if (inlineSgdbTarget) {
      window.api.logInfo(
        `Dispatching real-time cover preview event for ${game.app_name}`
      )
      window.dispatchEvent(
        new CustomEvent('heroicGameCoverChanged', {
          detail: {
            appName: game.app_name,
            runner: game.runner,
            art_cover: editCover,
            art_square: editSquare
          }
        })
      )
    } else {
      window.dispatchEvent(
        new CustomEvent('heroicGameCoverChanged', {
          detail: {
            appName: game.app_name,
            runner: game.runner,
            art_cover: effCover,
            art_square: effSquare
          }
        })
      )
    }
  }, [
    editCover,
    editSquare,
    game.app_name,
    game.runner,
    inlineSgdbTarget,
    game.art_cover,
    game.overrides?.art_cover,
    gameOverride?.art_cover,
    game.art_square,
    game.overrides?.art_square,
    gameOverride?.art_square
  ])

  const handleSideloadExeChange = async (newPath: string) => {
    setSideloadExe(newPath)
    try {
      const updatedGame: GameInfo = {
        runner: 'sideload',
        app_name: game.app_name,
        title: game.title,
        install: {
          executable: newPath,
          platform: game.install?.platform || 'windows',
          is_dlc: false
        },
        art_cover: game.art_cover || '',
        is_installed: Boolean(newPath),
        art_square: game.art_square || '',
        canRunOffline: true,
        browserUrl: game.browserUrl || '',
        customUserAgent: game.customUserAgent || '',
        launchFullScreen: game.launchFullScreen || false
      }

      syncFrontendStoreForSideload(updatedGame)

      await window.api.addNewApp(updatedGame)

      clearAvailabilityCache(game.app_name, 'sideload')
      window.dispatchEvent(
        new CustomEvent('heroicAvailabilityChanged', {
          detail: { appName: game.app_name, runner: 'sideload' }
        })
      )

      if (refreshLibrary) {
        await refreshLibrary({
          library: 'sideload',
          runInBackground: true,
          checkForUpdates: false
        })
      }
    } catch (err) {
      console.error('Error updating sideload executable:', err)
    }
  }

  const settingsContextValues = useSettingsContext({
    appName: game.app_name,
    gameInfo: game,
    runner: game.runner
  })

  const [addedToSteam, setAddedToSteam] = useState<boolean>(false)
  const [steamRefresh, setSteamRefresh] = useState<boolean>(false)
  const [hasShortcuts, setHasShortcuts] = useState<boolean>(false)
  const [showUninstallModal, setShowUninstallModal] = useState<boolean>(false)
  const [showSaveManager, setShowSaveManager] = useState<boolean>(false)
  const [showMoveModal, setShowMoveModal] = useState<boolean>(false)
  const [movedInstallPath, setMovedInstallPath] = useState<string>('')
  const [showDeleteModal, setShowDeleteModal] = useState<boolean>(false)
  const [isDeletingGame, _setIsDeletingGame] = useState<boolean>(false)
  const [deleteError, _setDeleteError] = useState<string | null>(null)

  useEffect(() => {
    setMovedInstallPath('')
  }, [game.app_name, game.runner])

  const effectiveInstallDirectory = useMemo(() => {
    const effectiveTitle = game.overrides?.title || game.title
    const candidates = collectCandidateInstallDirectories(
      [movedInstallPath, game.install?.install_path, game.folder_name],
      [sideloadExe, game.install?.executable],
      effectiveTitle
    )
    if (candidates.length > 0) return candidates[0]
    return (
      resolveGameRootInstallDirectory(
        movedInstallPath ||
          game.install?.install_path ||
          game.folder_name ||
          '',
        effectiveTitle
      ) ||
      sanitizeInstallPathString(
        movedInstallPath || game.install?.install_path || game.folder_name
      )
    )
  }, [
    movedInstallPath,
    game.install?.install_path,
    game.folder_name,
    sideloadExe,
    game.install?.executable,
    game.overrides?.title,
    game.title
  ])

  useEffect(() => {
    if (!showDeleteModal) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDeletingGame) {
        setShowDeleteModal(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [showDeleteModal, isDeletingGame])

  const handleDeleteGameConfirmed = async () => {
    const appNameToDelete = game.app_name
    const runnerToDelete = game.runner
    const persistedRootDir = effectiveInstallDirectory

    setShowDeleteModal(false)
    onClose()
    window.dispatchEvent(
      new CustomEvent('heroicSelectGameInline', { detail: { gameInfo: null } })
    )

    useRemovingGamesStore.getState().startRemoval(appNameToDelete, 'deleting')

    try {
      const res = await window.api.externalGamesDeleteGame(
        appNameToDelete,
        true
      )
      if (!res.success) {
        notify({
          title: 'Erro ao Deletar',
          body: res.error || 'Falha ao deletar o jogo do computador.'
        })
        useRemovingGamesStore.getState().finishRemoval(appNameToDelete)
        return
      }

      markGameAsUnavailable(appNameToDelete, runnerToDelete)
      const games = sideloadLibrary.get('games', [])
      const updatedGames = games.map((g) => {
        if (g.app_name === appNameToDelete) {
          const cleanDir =
            persistedRootDir ||
            sanitizeInstallPathString(g.install?.install_path) ||
            sanitizeInstallPathString(g.folder_name)
          return {
            ...g,
            is_installed: true,
            folder_name: cleanDir || g.folder_name,
            install: {
              ...(g.install || {}),
              install_path: cleanDir || g.install?.install_path,
              executable: ''
            }
          }
        }
        return g
      })
      sideloadLibrary.set('games', updatedGames)

      // Regra Canônica: Capa personalizada, capa original e metadados permanecem 100% intactos no Ghost
      ;(configStore as any).set('backup.lastModified', Date.now())
      window.dispatchEvent(new Event('backupStateChanged'))
      window.dispatchEvent(new Event('refreshLibrary'))
      if (refreshLibrary) {
        await refreshLibrary({
          library: runnerToDelete,
          runInBackground: false
        })
      }

      notify({
        title: 'Jogo Deletado do Computador',
        body: 'Arquivos físicos excluídos para liberar espaço. O card permanece na biblioteca como "Arquivos indisponíveis".'
      })
    } catch (err: any) {
      notify({
        title: 'Erro ao Deletar',
        body: err?.message || 'Erro inesperado ao deletar os arquivos do jogo.'
      })
    } finally {
      setTimeout(() => {
        useRemovingGamesStore.getState().finishRemoval(appNameToDelete)
      }, 500)
    }
  }

  const verboseLogs = settingsContextValues
    ? settingsContextValues.getSetting('verboseLogs', true)
    : true
  const setVerboseLogs = (newVal: boolean) => {
    if (settingsContextValues) {
      settingsContextValues.setSetting('verboseLogs', newVal)
    }
  }

  // O nome dado pelo usuário (override) vem sempre primeiro, inclusive em sideload/recomps
  const persistedTitle =
    gameOverride?.title || game.overrides?.title || game.title

  const [currentTitle, setCurrentTitle] = useState(persistedTitle)
  const diskSize = useGameDiskSize(game, persistedTitle)
  const navigate = useNavigate()
  const extInstallation = useMatchedExternalInstallation(game)
  // Origem atribuída pelo usuário (a mesma que o painel esquerdo mostra)
  const { storeId: assignedStoreId, store: assignedStore } =
    useGameStoreAssignment(game.app_name)
  const isFocusedTitle = useRef(false)

  const recompId =
    game.install?.recompId ||
    (game.app_name.startsWith('recomp-')
      ? game.app_name.slice('recomp-'.length)
      : undefined)

  const [recompMeta, setRecompMeta] = useState<{
    gameTitle?: string
    name?: string
    origin?: string
    originName?: string
    host?: 'github' | 'gitlab' | 'forgejo'
    hostName?: string
    repoUrl?: string
  }>(() => ({
    name: game.install?.recompName,
    origin: game.install?.recompOrigin,
    originName: game.install?.recompOriginName,
    repoUrl: game.install?.recompRepoUrl
  }))
  const [recompLinkHovered, setRecompLinkHovered] = useState(false)
  // Launcher próprio do projeto (YATMBLauncher.exe, "Project Horizons Launcher.exe"...), quando o recomp traz um.
  const [recompLauncher, setRecompLauncher] = useState<string | null>(null)
  const [recompLauncherBusy, setRecompLauncherBusy] = useState(false)
  const [recompLauncherError, setRecompLauncherError] = useState('')
  useEffect(() => {
    setRecompLauncher(null)
    setRecompLauncherError('')
    if (!recompId) return
    let alive = true
    void window.api
      .recompLauncherPath?.(recompId)
      .then((path) => {
        if (alive) setRecompLauncher(path || null)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [recompId])
  const openRecompLauncher = async () => {
    if (!recompId || recompLauncherBusy) return
    setRecompLauncherBusy(true)
    setRecompLauncherError('')
    try {
      const result = await window.api.recompOpenLauncher(recompId)
      if (!result.ok)
        setRecompLauncherError(result.error || 'O launcher não abriu.')
    } finally {
      setTimeout(() => setRecompLauncherBusy(false), 1500)
    }
  }

  useEffect(() => {
    if (!recompId) {
      setRecompMeta({})
      return
    }
    setRecompMeta({
      name: game.install?.recompName,
      origin: game.install?.recompOrigin,
      originName: game.install?.recompOriginName,
      repoUrl: game.install?.recompRepoUrl
    })
    let alive = true
    const loadRecompMeta = async () => {
      try {
        const info = await window.api.recompVersionInfo?.(recompId)
        if (!alive) return
        if (
          info?.gameTitle ||
          info?.recompName ||
          info?.origin ||
          info?.originName ||
          info?.host ||
          info?.hostName ||
          info?.repoUrl
        ) {
          setRecompMeta({
            gameTitle: info.gameTitle,
            name: info.recompName || game.install?.recompName,
            origin: info.origin || game.install?.recompOrigin,
            originName: info.originName || game.install?.recompOriginName,
            host: info.host,
            hostName: info.hostName,
            repoUrl: info.repoUrl || game.install?.recompRepoUrl
          })
          return
        }
        const list = await window.api.recompList?.({
          query: recompId,
          pageSize: 10
        })
        if (!alive) return
        const exact = list?.items?.find((item) => item.id === recompId)
        if (exact) {
          setRecompMeta({
            gameTitle: exact.game,
            name: exact.name,
            origin: exact.origin,
            originName: exact.originName,
            host: exact.host,
            hostName: exact.hostName,
            repoUrl:
              exact.repoUrl ||
              (exact.repo ? `https://github.com/${exact.repo}` : undefined) ||
              game.install?.recompRepoUrl
          })
        }
      } catch {
        /* mantém os metadados locais se o catálogo não estiver pronto */
      }
    }
    void loadRecompMeta()
    const stop = window.api.onRecompUpdated?.(() => void loadRecompMeta())
    return () => {
      alive = false
      stop?.()
    }
  }, [
    recompId,
    game.install?.recompName,
    game.install?.recompOrigin,
    game.install?.recompOriginName,
    game.install?.recompRepoUrl
  ])

  const recompProjectUrl = recompId
    ? recompMeta.repoUrl ||
      game.install?.recompRepoUrl ||
      recompLauncherUrl(recompId)
    : undefined
  /** Rota interna de "Detalhes do jogo" (Buscar Jogos) já abrindo este respectivo Recomp. */
  const recompDetailsTitle =
    recompMeta.gameTitle || currentTitle || game.title
  const recompDetailsRoute = recompId
    ? buildRecompDetailsRoute(recompId, recompDetailsTitle)
    : undefined
  /** Página oficial do jogo no site do RecompLauncher. */
  const recompStorePageUrl = recompId ? recompLauncherUrl(recompId) : undefined

  useEffect(() => {
    if (!isFocusedTitle.current) {
      setCurrentTitle(persistedTitle)
    }
  }, [game.app_name, game.runner, persistedTitle])

  // Dispatch custom event to notify GameCard of real-time title changes
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('heroicGameTitleChanged', {
        detail: {
          appName: game.app_name,
          runner: game.runner,
          title: currentTitle
        }
      })
    )
  }, [currentTitle, game.app_name, game.runner])

  // Abas e organização das seções (global para todos os jogos)
  const [isCustomizing, setIsCustomizing] = useState<boolean>(false)
  const [layout, setLayout] = useState<SettingsLayout>(() => loadLayout())
  const [activeTabId, setActiveTabId] = useState<string>(
    () => layout.tabs[0]?.id || ''
  )
  const activeTab =
    layout.tabs.find((tab) => tab.id === activeTabId) || layout.tabs[0]

  const updateLayout = (next: SettingsLayout) => {
    setLayout(next)
    saveLayout(next)
    window.dispatchEvent(new Event('ghostInlineSettingsLayoutChanged'))
  }

  // Outras janelas de configuração abertas recebem a nova organização
  useEffect(() => {
    const handler = () => setLayout(loadLayout())
    window.addEventListener('ghostInlineSettingsLayoutChanged', handler)
    return () =>
      window.removeEventListener('ghostInlineSettingsLayoutChanged', handler)
  }, [])

  // Busca manual de update para jogos de loja (Steam, Epic, GOG...)
  const [checkingStoreUpdate, setCheckingStoreUpdate] = useState(false)
  const handleStoreUpdateCheck = async () => {
    if (checkingStoreUpdate || !refreshLibrary) return
    setCheckingStoreUpdate(true)
    try {
      await refreshLibrary({
        library: game.runner,
        runInBackground: true,
        checkForUpdates: true
      })
    } catch (err) {
      console.error('Error checking game updates:', err)
    } finally {
      setCheckingStoreUpdate(false)
    }
  }

  // Carregar atalhos do Steam e do Sistema na inicialização
  useEffect(() => {
    let isMounted = true
    window.api.isAddedToSteam(game.app_name, game.runner).then((added) => {
      if (isMounted) setAddedToSteam(added)
    })
    window.api.shortcutsExists(game.app_name, game.runner).then((added) => {
      if (isMounted) setHasShortcuts(added)
    })
    return () => {
      isMounted = false
    }
  }, [game.app_name, game.runner])

  const handleToggleSteam = async () => {
    if (steamRefresh) return
    setSteamRefresh(true)
    try {
      if (addedToSteam) {
        await window.api.removeFromSteam(game.app_name, game.runner)
        setAddedToSteam(false)
      } else {
        const added = await window.api.addToSteam(game.app_name, game.runner)
        setAddedToSteam(added)
      }
    } catch (err) {
      console.error('Error toggling Steam shortcut:', err)
    } finally {
      setSteamRefresh(false)
    }
  }

  const handleShortcuts = () => {
    if (hasShortcuts) {
      window.api.removeShortcut(game.app_name, game.runner)
      setHasShortcuts(false)
    } else {
      window.api.addShortcut(game.app_name, game.runner, true)
      setHasShortcuts(true)
    }
  }

  const onBrowseFiles = () => {
    const target =
      movedInstallPath ||
      game.install?.install_path ||
      sideloadExe ||
      game.install?.executable ||
      game.folder_name
    if (target) {
      openGameFolder(
        target,
        !movedInstallPath &&
          !game.install?.install_path &&
          Boolean(sideloadExe || game.install?.executable)
      )
    }
  }

  const handleGameMoved = useCallback(
    async (newInstallPath: string, newExecutable?: string) => {
      setMovedInstallPath(newInstallPath)
      if (newExecutable) {
        setSideloadExe(newExecutable)
      }
      game.folder_name = newInstallPath
      if (game.install) {
        game.install.install_path = newInstallPath
        if (newExecutable) {
          game.install.executable = newExecutable
        }
      }

      if (game.runner === 'sideload') {
        const updatedGame: GameInfo = {
          ...game,
          folder_name: newInstallPath,
          install: {
            ...game.install,
            install_path: newInstallPath,
            executable:
              newExecutable || sideloadExe || game.install?.executable || ''
          }
        }
        syncFrontendStoreForSideload(updatedGame)
      }

      clearAvailabilityCache(game.app_name, game.runner)
      window.dispatchEvent(
        new CustomEvent('heroicAvailabilityChanged', {
          detail: { appName: game.app_name, runner: game.runner }
        })
      )

      if (refreshLibrary) {
        await refreshLibrary({
          library: game.runner,
          runInBackground: true,
          checkForUpdates: false
        })
      }
    },
    [game, refreshLibrary, sideloadExe]
  )

  const handleEdit = () => {
    // Para a interface nova e linda, a página de capas do SteamGridDB ocupará toda a interface
    setInlineSgdbTarget('square')
  }

  const handleEditOrigin = () => {
    showDialogModal({
      showDialog: true,
      title: 'Origem do jogo',
      message: (
        <GameOriginDialog
          appName={game.app_name}
          currentStoreId={assignedStoreId}
          onClose={() => showDialogModal({ showDialog: false })}
        />
      )
    })
  }

  const handleCoverTag = () => {
    const hasUpdate = Boolean(gameUpdates?.includes(game.app_name))
    const isNew = isGameNew(game.app_name, game.runner)
    showDialogModal({
      showDialog: true,
      title: 'Tag na capa',
      message: (
        <CoverTagDialog
          appName={game.app_name}
          coverSrc={
            gameOverride?.art_square ||
            game.overrides?.art_square ||
            game.art_square ||
            game.art_cover ||
            undefined
          }
          occupied={{
            ...(hasUpdate ? { 'top-left': 'UPDATE' } : {}),
            ...(isNew ? { 'top-right': 'NOVO' } : {})
          }}
          onClose={() => showDialogModal({ showDialog: false })}
        />
      )
    })
  }

  const handleDeleteCover = async () => {
    try {
      game.art_cover = ''
      game.art_square = ''
      if (game.overrides) {
        game.overrides.art_cover = ''
        game.overrides.art_square = ''
      }

      if (game.runner === 'sideload') {
        const hasExecutable = Boolean(
          (sideloadExe || game.install?.executable) &&
          (sideloadExe || game.install?.executable || '').trim().length > 0
        )
        const updatedGame: GameInfo = {
          ...game,
          runner: 'sideload',
          app_name: game.app_name,
          title: game.title,
          install: {
            ...game.install,
            executable: sideloadExe || game.install?.executable || '',
            platform: game.install?.platform || 'windows',
            is_dlc: false
          },
          art_cover: '',
          art_square: '',
          is_installed: game.accountProvider
            ? Boolean(game.is_installed && hasExecutable)
            : Boolean(game.is_installed),
          canRunOffline: true,
          browserUrl: game.browserUrl || '',
          customUserAgent: game.customUserAgent || '',
          launchFullScreen: game.launchFullScreen || false
        }

        syncFrontendStoreForSideload(updatedGame)

        await window.api.addNewApp(updatedGame)
        window.api.setGameMetadataOverride({
          appName: game.app_name,
          title: persistedTitle,
          art_cover: '',
          art_square: ''
        })
      } else {
        syncFrontendStoreForOverride(
          game.app_name,
          gameOverride?.title || game.overrides?.title || '',
          '',
          ''
        )

        window.api.setGameMetadataOverride({
          appName: game.app_name,
          title: gameOverride?.title || game.overrides?.title || '',
          art_cover: '',
          art_square: ''
        })
      }

      setEditCover('')
      setEditSquare('')

      window.dispatchEvent(
        new CustomEvent('heroicGameCoverChanged', {
          detail: {
            appName: game.app_name,
            runner: game.runner,
            art_cover: '',
            art_square: ''
          }
        })
      )

      if (refreshLibrary && game.runner === 'sideload') {
        await refreshLibrary({
          library: game.runner,
          runInBackground: true,
          checkForUpdates: false
        })
      }
    } catch (err) {
      console.error('Error deleting cover art:', err)
    }
  }

  const _confirmDeleteCover = () => {
    showDialogModal({
      title: t('delete_cover.title', 'Deletar Capa'),
      message: t(
        'delete_cover.message',
        'Você gostaria de deletar essa capa de jogo?'
      ),
      buttons: [
        {
          text: t('delete_cover.confirm', 'Deletar'),
          onClick: handleDeleteCover
        },
        {
          text: t('delete_cover.cancel', 'Cancelar'),
          onClick: () => null
        }
      ]
    })
  }

  const sectionHeaderStyle = {
    fontFamily: 'var(--secondary-font-family)',
    fontSize: '15px',
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.6)',
    marginBottom: '16px',
    borderBottom: '1px solid rgba(255, 255, 255, 0.05)',
    paddingBottom: '6px'
  }

  const renderActionButton = (id: string) => {
    switch (id) {
      case 'rename':
        return isEditingTitle ? (
          <GameTitleInput
            key={`rename-${game.app_name}`}
            game={game}
            title={currentTitle}
            setTitle={setCurrentTitle}
            isFocusedRef={isFocusedTitle}
            onBlur={() => setIsEditingTitle(false)}
          />
        ) : (
          <ActionButton
            key="rename"
            icon={<TitleIcon />}
            label={`Nome de jogo: ${currentTitle || 'inserir nome'}`}
            onClick={() => setIsEditingTitle(true)}
            maxLines={MAX_GAME_TITLE_LINES}
            tooltip={currentTitle || undefined}
          />
        )
      case 'edit-cover':
        return (
          <ActionButton
            key="edit-cover"
            icon={<ImageIcon />}
            label={
              game.runner === 'sideload'
                ? t('button.sideload.edit-cover', 'Editar capa do jogo')
                : t('button.edit-cover', 'Editar capa do jogo')
            }
            onClick={handleEdit}
          />
        )
      case 'cover-tag':
        return (
          <ActionButton
            key="cover-tag"
            icon={<LocalOfferIcon />}
            label={
              coverTag
                ? `Tag na capa: ${coverTag.text}`
                : 'Adicionar tag na capa'
            }
            onClick={handleCoverTag}
          />
        )
      case 'shortcut':
        return (
          <ActionButton
            key="shortcut"
            icon={<ShortcutIcon />}
            label={
              hasShortcuts
                ? t('submenu.removeShortcut', 'Remover atalhos')
                : t('submenu.addShortcut', 'Adicionar atalho')
            }
            onClick={handleShortcuts}
            steamBrandColor={hasShortcuts}
          />
        )
      case 'browse':
        return (
          <ActionButton
            key="browse"
            icon={<FolderIcon />}
            label={t('button.browse_files', 'Navegar pelos arquivos')}
            onClick={onBrowseFiles}
          />
        )
      case 'move-install':
        return (
          <ActionButton
            key="move-install"
            icon={<DriveFileMoveIcon style={{ color: '#66c0f4' }} />}
            label="Mover Jogo de HD"
            onClick={() => setShowMoveModal(true)}
            steamBrandColor={true}
          />
        )
      case 'categories':
        return (
          <ActionButton
            key="categories"
            icon={<FormatListBulletedIcon />}
            label={t('submenu.categories', 'Categorias')}
            onClick={() => openGameCategoriesModal(game)}
          />
        )
      case 'store-origin': {
        const originName = assignedStoreId
          ? assignedStore?.name || assignedStoreId
          : recompId
            ? 'Recomp'
            : 'Sem loja (Sideload)'
        return (
          <ActionButton
            key="store-origin"
            icon={
              <span
                style={{
                  display: 'inline-flex',
                  width: 20,
                  height: 20,
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <StoreLogos
                  runner={game.runner as Runner}
                  appName={game.app_name}
                  className="store-icon"
                />
              </span>
            }
            label={`Origem do jogo: ${originName}`}
            tooltip="Editar de qual loja/fonte o jogo vem"
            onClick={handleEditOrigin}
          />
        )
      }
      case 'saves':
        return (
          <ActionButton
            key="saves"
            icon={<SecurityIcon style={{ color: '#00ffff' }} />}
            label="GhostShield Saves"
            onClick={() => setShowSaveManager(true)}
            steamBrandColor={true}
          />
        )
      case 'steam':
        return (
          <ActionButton
            key="steam"
            icon={
              steamRefresh ? (
                <CircularProgress size={18} style={{ color: '#66c0f4' }} />
              ) : (
                <FontAwesomeIcon icon={faSteam} style={{ fontSize: '18px' }} />
              )
            }
            label={
              addedToSteam
                ? t('submenu.removeFromSteam', 'Remover do Steam')
                : t('submenu.addToSteam', 'Adicionar ao Steam')
            }
            onClick={handleToggleSteam}
            steamBrandColor={addedToSteam}
          />
        )
      case 'logs':
        return (
          <ActionButton
            key="logs"
            icon={<TerminalIcon />}
            label={
              verboseLogs
                ? t('button.verboseLogs.disable', 'Desativar logs detalhados')
                : t('button.verboseLogs.enable', 'Ativar logs detalhados')
            }
            onClick={() => setVerboseLogs(!verboseLogs)}
            steamBrandColor={verboseLogs}
          />
        )
      case 'uninstall':
        return (
          <ActionButton
            key="uninstall"
            icon={<DeleteIcon />}
            label={
              game.runner === 'sideload' || !game.is_installed
                ? t('button.remove', 'Remover da Biblioteca')
                : t('button.uninstall', 'Desinstalar')
            }
            onClick={() => setShowUninstallModal(true)}
            danger
          />
        )
      case 'delete-game':
        return (
          <ActionButton
            key="delete-game"
            icon={<FontAwesomeIcon icon={faTrashAlt} />}
            label="Deletar do Computador"
            onClick={() => setShowDeleteModal(true)}
            danger
          />
        )
      default:
        return null
    }
  }

  const infoCardStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    padding: '7px 16px',
    minHeight: '40px',
    background: 'rgba(255, 255, 255, 0.05)',
    border: '1px solid rgba(255, 255, 255, 0.1)',
    borderRadius: '10px',
    color: 'rgba(255, 255, 255, 0.8)',
    fontSize: '14px',
    fontWeight: 500,
    boxSizing: 'border-box',
    width: '100%'
  }

  const infoIconStyle: React.CSSProperties = {
    width: '24px',
    display: 'flex',
    justifyContent: 'center',
    fontSize: '17px',
    opacity: 0.7,
    flexShrink: 0
  }

  const roundButtonStyle = (busy: boolean): React.CSSProperties => ({
    width: '30px',
    height: '30px',
    borderRadius: '50%',
    padding: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'rgba(255, 255, 255, 0.05)',
    border: '1px solid rgba(255, 255, 255, 0.15)',
    color: '#94a3b8',
    cursor: busy ? 'wait' : 'pointer',
    outline: 'none',
    flexShrink: 0
  })

  const renderSection = (id: string): React.ReactNode => {
    switch (id) {
      case 'size':
        return (
          <div
            style={{
              ...infoCardStyle,
              cursor: game.is_installed ? 'pointer' : undefined
            }}
            title={
              game.is_installed
                ? 'Espaço ocupado pela pasta do jogo no disco (valor salvo). Clique para recalcular.'
                : 'Espaço ocupado pela pasta do jogo no disco'
            }
            onClick={() => {
              if (game.is_installed && !diskSize.measuring) diskSize.refresh()
            }}
          >
            <div style={infoIconStyle}>
              <FontAwesomeIcon icon={faHdd} />
            </div>
            <span>
              Tamanho em disco:{' '}
              {diskSize.text ||
                (diskSize.measuring
                  ? 'Calculando...'
                  : game.is_installed
                    ? 'Desconhecido'
                    : 'Não instalado')}
              {diskSize.text && diskSize.measuring && (
                <span style={{ opacity: 0.6 }}> (atualizando...)</span>
              )}
            </span>
          </div>
        )
      case 'version': {
        const usesSourceTracking =
          isPirateGame || game.runner === 'sideload' || Boolean(recompId)
        const storeHasUpdate = Boolean(gameUpdates?.includes(game.app_name))
        const runnerNames: Record<string, string> = {
          steam: 'Steam',
          legendary: 'Epic Games',
          gog: 'GOG',
          nile: 'Amazon',
          zoom: 'Zoom',
          sideload: 'Sideload'
        }
        let storeIcon: React.ReactNode
        let storeName: string
        if (recompId) {
          storeIcon = <RecompLogo size={18} />
          storeName = 'Recomp'
        } else if (assignedStoreId && !isPiratasLikeStore(assignedStoreId)) {
          // Loja escolhida pelo usuário: mesma origem do painel esquerdo
          storeIcon = (
            <StoreLogos
              runner={game.runner}
              appName={game.app_name}
              className="store-icon"
            />
          )
          storeName = assignedStore?.name || assignedStoreId
        } else if (extInstallation) {
          storeIcon = (
            <InlineExternalStoreLogo
              providerId={extInstallation.game.providerId}
              providerName={extInstallation.game.providerName}
              iconUrl={extInstallation.game.providerIcon}
              size={18}
            />
          )
          storeName = extInstallation.game.providerName
        } else {
          storeIcon = (
            <StoreLogos
              runner={game.runner}
              appName={game.app_name}
              className="store-icon"
            />
          )
          storeName = isPirateGame
            ? 'Sideload / Piratas'
            : runnerNames[game.runner] || game.runner
        }

        const versionAndStoreRow = (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              flexWrap: 'nowrap',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              width: '100%'
            }}
          >
            <div style={infoIconStyle}>
              <FontAwesomeIcon icon={faTag} />
            </div>
            <span>Versão:</span>
            {usesSourceTracking ? (
              <GameVersionBadge game={game} circularCheckButton inline />
            ) : (
              <>
                <span style={{ color: '#00ffff', fontWeight: 600 }}>
                  {game.install?.version || 'Sem versão'}
                </span>
                {storeHasUpdate && (
                  <span style={{ color: '#4ade80', fontSize: '12px' }}>
                    Update disponível
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void handleStoreUpdateCheck()}
                  disabled={checkingStoreUpdate}
                  title="Buscar update manualmente"
                  aria-label="Buscar update manualmente"
                  style={roundButtonStyle(checkingStoreUpdate)}
                >
                  <FontAwesomeIcon
                    icon={checkingStoreUpdate ? faSpinner : faSyncAlt}
                    spin={checkingStoreUpdate}
                    style={{ fontSize: '13px' }}
                  />
                </button>
              </>
            )}
            <span
              style={{
                width: '1px',
                alignSelf: 'stretch',
                background: 'rgba(255, 255, 255, 0.15)',
                margin: '0 4px',
                flexShrink: 0
              }}
            />
            <span>Loja:</span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                color: '#fff',
                fontWeight: 600,
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              <span
                style={{
                  display: 'inline-flex',
                  minWidth: 18,
                  height: 18,
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                {storeIcon}
              </span>
              {storeName}
            </span>
            {recompDetailsRoute && recompStorePageUrl ? (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  flexShrink: 0
                }}
              >
                <button
                  type="button"
                  onClick={() => navigate(recompDetailsRoute)}
                  title={`Abrir detalhes de ${recompDetailsTitle} em Buscar Jogos`}
                  aria-label={`Abrir detalhes de ${recompDetailsTitle} em Buscar Jogos`}
                  style={roundButtonStyle(false)}
                >
                  <FontAwesomeIcon
                    icon={faStore}
                    style={{ fontSize: '12px' }}
                  />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    window.api.openExternalUrl(recompStorePageUrl)
                  }
                  title={`Abrir página de ${recompMeta.name || game.install?.recompName || recompId} no RecompLauncher (${recompStorePageUrl})`}
                  aria-label={`Abrir página de ${recompMeta.name || game.install?.recompName || recompId} no RecompLauncher`}
                  style={roundButtonStyle(false)}
                >
                  <FontAwesomeIcon
                    icon={faExternalLinkAlt}
                    style={{ fontSize: '12px' }}
                  />
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  navigate(
                    `/external-games?q=${encodeURIComponent(currentTitle || game.title)}`
                  )
                }}
                title="Procurar este jogo na busca de jogos do Ghost"
                aria-label="Procurar este jogo na busca de jogos do Ghost"
                style={roundButtonStyle(false)}
              >
                <FontAwesomeIcon
                  icon={faExternalLinkAlt}
                  style={{ fontSize: '12px' }}
                />
              </button>
            )}
          </div>
        )

        return (
          <div
            style={{
              ...infoCardStyle,
              flexWrap: 'nowrap',
              whiteSpace: 'nowrap',
              overflow: 'hidden'
            }}
          >
            {versionAndStoreRow}
          </div>
        )
      }
      case 'recomp-info': {
        if (!recompId) return null
        const resolvedOrigin = recompMeta.origin || game.install?.recompOrigin
        const resolvedOriginName = resolveRecompOriginName(
          resolvedOrigin,
          recompMeta.originName || game.install?.recompOriginName
        )
        const resolvedOfficialName =
          recompMeta.name || game.install?.recompName || recompId
        const gitPlatform = resolveGitPlatform({
          url: recompProjectUrl,
          host: recompMeta.host,
          hostName: recompMeta.hostName
        })

        return (
          <div
            style={{
              ...infoCardStyle,
              flexWrap: 'nowrap',
              whiteSpace: 'nowrap',
              overflow: 'hidden'
            }}
          >
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '12px',
                flexShrink: 0
              }}
              title={`Plataforma original: ${resolvedOriginName}`}
            >
              <span
                style={{
                  width: '24px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <RecompPlatformLogo
                  origin={resolvedOrigin}
                  originName={resolvedOriginName}
                  size={18}
                />
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <span style={{ color: 'rgba(255, 255, 255, 0.65)' }}>
                  Plataforma:
                </span>
                <span style={{ color: '#fff', fontWeight: 600 }}>
                  {resolvedOriginName}
                </span>
              </span>
            </div>
            <span
              style={{
                width: '1px',
                alignSelf: 'stretch',
                background: 'rgba(255, 255, 255, 0.15)',
                margin: '0 4px',
                flexShrink: 0
              }}
            />
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                minWidth: 0,
                flex: 1,
                overflow: 'hidden'
              }}
            >
              <span
                style={{
                  color: 'rgba(255, 255, 255, 0.65)',
                  flexShrink: 0
                }}
              >
                Recomp:
              </span>
              <button
                type="button"
                onClick={() => {
                  if (recompProjectUrl) {
                    window.api.openExternalUrl(recompProjectUrl)
                  }
                }}
                onMouseEnter={() => setRecompLinkHovered(true)}
                onMouseLeave={() => setRecompLinkHovered(false)}
                title={
                  recompProjectUrl
                    ? `Abrir página oficial do projeto no ${gitPlatform.label}: ${recompProjectUrl}`
                    : `Nome oficial do Recomp: ${resolvedOfficialName}`
                }
                aria-label={`Abrir página oficial do projeto ${resolvedOfficialName} no ${gitPlatform.label}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  minWidth: 0,
                  maxWidth: '100%',
                  overflow: 'hidden',
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  margin: 0,
                  font: 'inherit',
                  color: '#00ffff',
                  fontWeight: 600,
                  cursor: recompProjectUrl ? 'pointer' : 'default',
                  outline: 'none'
                }}
              >
                <span
                  style={{
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    textDecoration:
                      recompLinkHovered && recompProjectUrl
                        ? 'underline'
                        : 'none'
                  }}
                >
                  {resolvedOfficialName}
                </span>
                {recompProjectUrl && (
                  <span style={roundButtonStyle(false)}>
                    <GitPlatformIcon
                      url={recompProjectUrl}
                      host={recompMeta.host}
                      hostName={recompMeta.hostName}
                      size={14}
                    />
                  </span>
                )}
              </button>
            </div>
            {recompLauncher && (
              <button
                type="button"
                onClick={() => void openRecompLauncher()}
                disabled={recompLauncherBusy}
                title={
                  recompLauncherError ||
                  `Abrir o launcher do projeto: ${recompLauncher}`
                }
                aria-label={`Abrir o launcher do projeto ${resolvedOfficialName}`}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  flexShrink: 0,
                  marginLeft: '8px',
                  padding: '4px 12px',
                  borderRadius: '999px',
                  background: 'rgba(0, 255, 255, 0.08)',
                  border: `1px solid ${recompLauncherError ? '#ff4d6d' : 'rgba(0, 255, 255, 0.45)'}`,
                  color: recompLauncherError ? '#ff4d6d' : '#00ffff',
                  fontWeight: 600,
                  fontSize: '12px',
                  cursor: recompLauncherBusy ? 'wait' : 'pointer',
                  outline: 'none'
                }}
              >
                <FontAwesomeIcon
                  icon={recompLauncherBusy ? faSpinner : faRocket}
                  spin={recompLauncherBusy}
                  style={{ fontSize: '12px' }}
                />
                Abrir launcher
              </button>
            )}
          </div>
        )
      }
      case 'alt-exe':
        return <AlternativeExe />
      case 'sideload-exe':
        if (game.runner !== 'sideload' || game.install?.platform === 'Browser')
          return null
        return (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr auto',
              alignItems: 'end',
              rowGap: '4px'
            }}
          >
            <label
              htmlFor="sideload-exe-inline"
              style={{
                margin: 0,
                fontSize: 'var(--text-md)',
                fontWeight: 'normal',
                color: 'var(--text-secondary)',
                justifySelf: 'start',
                textAlign: 'left'
              }}
            >
              {t('sideload.info.exe', 'Select Executable')}
            </label>
            <InfoBox
              align="right"
              text={t(
                'sideload.import-hint.title',
                'Important! Are you adding a game from Epic/GOG/Amazon? Click here!'
              )}
            >
              <div className="sideloadImportHint">
                <Trans
                  i18n={i18n}
                  ns="gamepage"
                  i18nKey="sideload.import-hint.content"
                >
                  Do NOT use this feature for that.
                  <br />
                  Instead, <NavLink to={'/login'}>log into</NavLink> the store,
                  look for the game in your library, open the installation
                  dialog, and click the &quot;Import Game&quot; button
                </Trans>
              </div>
            </InfoBox>
            <div style={{ gridColumn: '1 / -1' }}>
              <PathSelectionBox
                type="file"
                onPathChange={handleSideloadExeChange}
                path={sideloadExe}
                placeholder={t('sideload.info.exe', 'Select Executable')}
                pathDialogTitle={t('box.sideload.exe', 'Select Executable')}
                pathDialogDefaultPath={
                  sideloadExe ||
                  game.install?.executable ||
                  game.install?.install_path ||
                  ''
                }
                htmlId="sideload-exe-inline"
                noDeleteButton
                openFolderOnClick
              />
            </div>
            {/* ROM do jogo (recomps hoje; emuladores, Switch e arcades depois). */}
            <GameRomField game={game} />
          </div>
        )
      case 'gamepad-exit':
        return <GamepadExitShortcutSection scope="game" />
      case 'launcher-args':
        return <LauncherArgs />
      case 'scripts':
        return (
          <div>
            <h3 style={sectionHeaderStyle}>Scripts e Softwares</h3>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '20px'
              }}
            >
              <BeforeLaunchScriptPath />
              <AfterLaunchScriptPath />
            </div>
          </div>
        )
      case 'env-vars':
        return <EnvVariablesTable />
      default:
        return renderActionButton(id)
    }
  }

  if (!settingsContextValues) {
    return (
      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(30, 34, 40, 0.4)',
          backdropFilter: 'blur(10px)',
          borderRadius: '16px',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          padding: '24px',
          marginTop: '-9px',
          marginRight: '15px',
          height: '100%',
          minHeight: 0
        }}
      >
        <UpdateComponent />
      </div>
    )
  }

  if (inlineSgdbTarget) {
    const platformIcon = () => {
      const appPlatform = (game.install?.platform || 'windows').toLowerCase()
      let icon = faGlobe
      if (appPlatform.includes('win')) icon = faWindows
      else if (appPlatform.includes('linux')) icon = faLinux
      else if (appPlatform.includes('mac') || appPlatform.includes('osx'))
        icon = faApple

      return (
        <FontAwesomeIcon
          style={{ opacity: 0.6, fontSize: '16px' }}
          icon={icon}
        />
      )
    }

    return (
      <div
        className="inline-game-settings-container"
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          background: 'rgba(20, 24, 30, 0.45)',
          backdropFilter: 'blur(10px)',
          borderRadius: '16px',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          boxShadow: '0 10px 30px rgba(0, 0, 0, 0.4)',
          padding: '16px',
          marginTop: '0px',
          marginRight: '15px',
          marginBottom: '4px',
          height: 'calc(100% - 4px)',
          minHeight: 0,
          boxSizing: 'border-box',
          overflow: 'hidden'
        }}
      >
        <div
          style={{
            display: 'flex',
            gap: '0px',
            flex: 1,
            minHeight: 0,
            overflow: 'hidden'
          }}
        >
          {/* Coluna Esquerda: Previews (Imagem 1) */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              width: '260px',
              flexShrink: 0,
              borderRight: '1px solid rgba(255, 255, 255, 0.08)',
              paddingRight: '12px',
              height: '100%',
              overflowY: 'auto'
            }}
          >
            {/* Capa Vertical */}
            <div style={{ marginBottom: '16px' }}>
              <span
                style={{
                  display: 'block',
                  fontSize: '13px',
                  fontWeight: '700',
                  color: 'rgba(255, 255, 255, 0.6)',
                  marginBottom: '8px'
                }}
              >
                Capa Vertical (Poster)
              </span>
              <div
                style={{
                  position: 'relative',
                  cursor: 'pointer',
                  borderRadius: '10px',
                  overflow: 'hidden',
                  border:
                    inlineSgdbTarget === 'square'
                      ? '3px solid #3cf2e6'
                      : '3px solid rgba(255, 255, 255, 0.08)',
                  transition: 'all 0.2s ease',
                  transform:
                    inlineSgdbTarget === 'square' ? 'scale(1.02)' : 'none',
                  boxShadow:
                    inlineSgdbTarget === 'square'
                      ? '0 0 15px rgba(60, 242, 230, 0.35)'
                      : 'none'
                }}
                onClick={() => setInlineSgdbTarget('square')}
                title="Clique para buscar e selecionar Capas Verticais (Grids) no SteamGridDB"
              >
                <CachedImage
                  style={{
                    width: '100%',
                    aspectRatio: '2/3',
                    objectFit: 'cover',
                    display: 'block'
                  }}
                  src={
                    editSquare ||
                    gameOverride?.art_square ||
                    game.overrides?.art_square ||
                    game.art_square ||
                    fallbackImage
                  }
                />
              </div>
            </div>

            {/* Banner Horizontal (Hero) */}
            <div style={{ marginBottom: '16px' }}>
              <span
                style={{
                  display: 'block',
                  fontSize: '13px',
                  fontWeight: '700',
                  color: 'rgba(255, 255, 255, 0.6)',
                  marginBottom: '8px'
                }}
              >
                Banner Horizontal (Hero)
              </span>
              <div
                style={{
                  position: 'relative',
                  cursor: 'pointer',
                  borderRadius: '10px',
                  overflow: 'hidden',
                  border:
                    inlineSgdbTarget === 'cover'
                      ? '3px solid #3cf2e6'
                      : '3px solid rgba(255, 255, 255, 0.08)',
                  transition: 'all 0.2s ease',
                  transform:
                    inlineSgdbTarget === 'cover' ? 'scale(1.02)' : 'none',
                  boxShadow:
                    inlineSgdbTarget === 'cover'
                      ? '0 0 15px rgba(60, 242, 230, 0.35)'
                      : 'none'
                }}
                onClick={() => setInlineSgdbTarget('cover')}
                title="Clique para buscar e selecionar Banners Horizontais (Heroes) no SteamGridDB"
              >
                <CachedImage
                  style={{
                    width: '100%',
                    aspectRatio: '16/9',
                    objectFit: 'cover',
                    display: 'block'
                  }}
                  src={
                    editCover ||
                    gameOverride?.art_cover ||
                    game.overrides?.art_cover ||
                    game.art_cover ||
                    fallbackImage
                  }
                />
              </div>
            </div>

            {/* Informações do Jogo */}
            <div
              style={{
                marginTop: 'auto',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingTop: '16px',
                borderTop: '1px solid rgba(255, 255, 255, 0.08)'
              }}
            >
              <span
                style={{
                  fontSize: '15px',
                  fontWeight: '600',
                  color: '#fff',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  marginRight: '8px'
                }}
              >
                {currentTitle}
              </span>
              {platformIcon()}
            </div>
          </div>

          {/* Coluna Direita: SteamGridDBPicker */}
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              minWidth: 0,
              height: '100%'
            }}
          >
            <SteamGridDBPicker
              initialTitle={currentTitle}
              mode={inlineSgdbTarget === 'cover' ? 'heroes' : 'grids'}
              hideCloseButton={false}
              onClose={() => setInlineSgdbTarget(null)}
              onSelect={(url: string) => {
                if (inlineSgdbTarget === 'cover') {
                  setEditCover(url)
                } else {
                  setEditSquare(url)
                }
              }}
            />
          </div>
        </div>

        {/* Footer com botões Terminar / Cancelar */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '12px',
            marginTop: '16px',
            width: '100%',
            borderTop: '1px solid rgba(255, 255, 255, 0.08)',
            paddingTop: '16px'
          }}
        >
          <button
            onClick={() => setInlineSgdbTarget(null)}
            style={{
              backgroundColor: 'rgba(255, 255, 255, 0.06)',
              color: 'rgba(255, 255, 255, 0.8)',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              borderRadius: '8px',
              padding: '10px 24px',
              fontSize: '14px',
              fontWeight: '700',
              cursor: 'pointer',
              textTransform: 'uppercase',
              transition: 'background-color 0.2s'
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.backgroundColor =
                'rgba(255, 255, 255, 0.12)'
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.backgroundColor =
                'rgba(255, 255, 255, 0.06)'
            }}
          >
            Cancelar
          </button>
          <button
            onClick={async () => {
              setInlineSgdbTarget(null)
              try {
                if (game.runner === 'sideload') {
                  const hasExecutable = Boolean(
                    game.install?.executable &&
                    game.install.executable.trim().length > 0
                  )
                  const updatedGame: GameInfo = {
                    ...game,
                    runner: 'sideload',
                    app_name: game.app_name,
                    title: game.title,
                    install: {
                      ...game.install,
                      executable: game.install?.executable || '',
                      platform: game.install?.platform || 'windows',
                      is_dlc: false
                    },
                    art_cover: editCover || game.art_cover || '',
                    is_installed: game.accountProvider
                      ? Boolean(game.is_installed && hasExecutable)
                      : Boolean(game.is_installed),
                    art_square: editSquare || game.art_square || '',
                    canRunOffline: true,
                    browserUrl: game.browserUrl || '',
                    customUserAgent: game.customUserAgent || '',
                    launchFullScreen: game.launchFullScreen || false
                  }

                  syncFrontendStoreForSideload(updatedGame)
                  await window.api.addNewApp(updatedGame)

                  window.api.setGameMetadataOverride({
                    appName: game.app_name,
                    title: persistedTitle,
                    art_cover: editCover,
                    art_square: editSquare
                  })
                } else {
                  const finalCover =
                    editCover ||
                    game.overrides?.art_cover ||
                    game.art_cover ||
                    ''
                  const finalSquare =
                    editSquare ||
                    game.overrides?.art_square ||
                    game.art_square ||
                    ''

                  syncFrontendStoreForOverride(
                    game.app_name,
                    gameOverride?.title || game.overrides?.title || '',
                    finalCover,
                    finalSquare
                  )

                  window.api.setGameMetadataOverride({
                    appName: game.app_name,
                    title: gameOverride?.title || game.overrides?.title || '',
                    art_cover: finalCover,
                    art_square: finalSquare
                  })
                }

                if (refreshLibrary && game.runner === 'sideload') {
                  await refreshLibrary({
                    library: game.runner,
                    runInBackground: true,
                    checkForUpdates: false
                  })
                }
              } catch (err) {
                console.error('Error saving inline SteamGridDB art:', err)
              }
            }}
            style={{
              backgroundColor: '#50e3c2',
              color: '#12161a',
              border: 'none',
              borderRadius: '8px',
              padding: '10px 24px',
              fontSize: '14px',
              fontWeight: '700',
              cursor: 'pointer',
              textTransform: 'uppercase',
              transition: 'transform 0.2s, background-color 0.2s'
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = 'scale(1.03)'
              e.currentTarget.style.backgroundColor = '#40d3b2'
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = 'scale(1)'
              e.currentTarget.style.backgroundColor = '#50e3c2'
            }}
          >
            Terminar
          </button>
        </div>
      </div>
    )
  }

  return (
    <SettingsContext.Provider value={settingsContextValues}>
      <div
        className="inline-game-settings-container"
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          background: 'rgba(20, 24, 30, 0.45)',
          backdropFilter: 'blur(10px)',
          borderRadius: '16px',
          border: '1px solid rgba(255, 255, 255, 0.1)',
          boxShadow: '0 10px 30px rgba(0, 0, 0, 0.4)',
          padding: '16px',
          marginTop: '0px',
          marginRight: '15px',
          marginBottom: '4px',
          height: 'calc(100% - 4px)',
          minHeight: 0,
          boxSizing: 'border-box',
          overflow: 'hidden'
        }}
      >
        <style
          dangerouslySetInnerHTML={{
            __html: `
          .inline-game-settings-container .helpLink {
            height: auto !important;
            margin-block-start: 0 !important;
          }
          .inline-game-settings-container .textInputFieldWrapper label,
          .inline-game-settings-container .tableFieldWrapper label {
            font-size: var(--text-md) !important;
          }
          .inline-game-settings-container input[type='text'],
          .inline-game-settings-container input[type='password'],
          .inline-game-settings-container .MuiOutlinedInput-root,
          .inline-game-settings-container .selectStyle,
          .inline-game-settings-container select,
          .inline-game-settings-container textarea,
          .inline-game-settings-container .textInputFieldWrapper input,
          .inline-game-settings-container .selectFieldWrapper select,
          .inline-game-settings-container .selectFieldWrapper .selectStyle,
          .inline-game-settings-container .selectFieldWrapper .MuiOutlinedInput-root {
            background: rgba(255, 255, 255, 0.05) !important;
            border: 1px solid rgba(255, 255, 255, 0.1) !important;
            backdrop-filter: blur(8px) !important;
            box-shadow: 0 4px 15px rgba(0, 0, 0, 0.2) !important;
            transition: all 0.25s ease !important;
            outline: none !important;
          }
          .inline-game-settings-container .MuiOutlinedInput-notchedOutline {
            border: none !important;
          }
          .inline-game-settings-container input[type='text']:hover:not(:disabled),
          .inline-game-settings-container input[type='password']:hover:not(:disabled),
          .inline-game-settings-container .MuiOutlinedInput-root:hover:not(:disabled),
          .inline-game-settings-container .selectStyle:hover:not(:disabled),
          .inline-game-settings-container select:hover:not(:disabled),
          .inline-game-settings-container textarea:hover:not(:disabled),
          .inline-game-settings-container .textInputFieldWrapper input:hover:not(:disabled),
          .inline-game-settings-container .selectFieldWrapper select:hover:not(:disabled),
          .inline-game-settings-container .selectFieldWrapper .selectStyle:hover:not(:disabled),
          .inline-game-settings-container .selectFieldWrapper .MuiOutlinedInput-root:hover:not(:disabled) {
            background: rgba(255, 255, 255, 0.08) !important;
            border-color: rgba(255, 255, 255, 0.2) !important;
          }
          .inline-game-settings-container input[type='text']:focus:not(:disabled),
          .inline-game-settings-container input[type='text']:focus-within:not(:disabled),
          .inline-game-settings-container input[type='password']:focus:not(:disabled),
          .inline-game-settings-container input[type='password']:focus-within:not(:disabled),
          .inline-game-settings-container .MuiOutlinedInput-root:focus:not(:disabled),
          .inline-game-settings-container .MuiOutlinedInput-root:focus-within:not(:disabled),
          .inline-game-settings-container .selectStyle:focus:not(:disabled),
          .inline-game-settings-container .selectStyle:focus-within:not(:disabled),
          .inline-game-settings-container select:focus:not(:disabled),
          .inline-game-settings-container select:focus-within:not(:disabled),
          .inline-game-settings-container textarea:focus:not(:disabled),
          .inline-game-settings-container textarea:focus-within:not(:disabled),
          .inline-game-settings-container .textInputFieldWrapper input:focus:not(:disabled),
          .inline-game-settings-container .textInputFieldWrapper input:focus-within:not(:disabled),
          .inline-game-settings-container .selectFieldWrapper select:focus:not(:disabled),
          .inline-game-settings-container .selectFieldWrapper select:focus-within:not(:disabled),
          .inline-game-settings-container .selectFieldWrapper .selectStyle:focus:not(:disabled),
          .inline-game-settings-container .selectFieldWrapper .selectStyle:focus-within:not(:disabled),
          .inline-game-settings-container .selectFieldWrapper .MuiOutlinedInput-root:focus:not(:disabled),
          .inline-game-settings-container .selectFieldWrapper .MuiOutlinedInput-root:focus-within:not(:disabled) {
            background: rgba(255, 255, 255, 0.1) !important;
            border-color: #00ffff !important;
            box-shadow: 0 0 10px rgba(0, 255, 255, 0.25) !important;
            outline: none !important;
          }
          
          /* Remove default outlines and focus indicators */
          .inline-game-settings-container select:focus,
          .inline-game-settings-container [role="combobox"]:focus,
          .inline-game-settings-container [role="checkbox"]:focus,
          .inline-game-settings-container .MuiSelect-select:focus,
          .inline-game-settings-container .MuiOutlinedInput-input:focus,
          .inline-game-settings-container *:focus,
          .inline-game-settings-container *:focus-visible {
            outline: none !important;
            outline-offset: 0 !important;
            box-shadow: none !important;
          }

          @keyframes ghostFadeInScale {
            from { opacity: 0; transform: scale(0.95); }
            to { opacity: 1; transform: scale(1); }
          }
        `
          }}
        />
        {showUninstallModal && (
          <UninstallModal
            appName={game.app_name}
            runner={game.runner}
            isDlc={Boolean(game.install?.is_dlc)}
            onClose={() => setShowUninstallModal(false)}
          />
        )}
        {showSaveManager && (
          <GhostShieldSaveManager
            isOpen={showSaveManager}
            onClose={() => setShowSaveManager(false)}
            game={game}
          />
        )}
        {showMoveModal && (
          <MoveGameModal
            isOpen={showMoveModal}
            game={
              movedInstallPath
                ? {
                    ...game,
                    folder_name: movedInstallPath,
                    install: {
                      ...game.install,
                      install_path: movedInstallPath,
                      executable: sideloadExe || game.install?.executable || ''
                    }
                  }
                : game
            }
            currentTitle={currentTitle}
            currentExecutable={sideloadExe || game.install?.executable}
            onClose={() => setShowMoveModal(false)}
            onMoved={handleGameMoved}
          />
        )}
        {showDeleteModal && (
          <div
            className="ghostDeleteModalOverlay"
            onClick={() => !isDeletingGame && setShowDeleteModal(false)}
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(5, 8, 15, 0.82)',
              backdropFilter: 'blur(8px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 99999,
              padding: '20px'
            }}
          >
            <div
              className="ghostDeleteModalCard"
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: '560px',
                background: '#131a20',
                borderRadius: '16px',
                border: '1px solid rgba(255, 82, 82, 0.45)',
                boxShadow: '0 0 35px rgba(255, 82, 82, 0.25)',
                padding: '24px',
                display: 'flex',
                flexDirection: 'column',
                gap: '18px',
                color: '#fff',
                position: 'relative'
              }}
            >
              {/* Botão Fechar Sem Moldura (Regra 12) */}
              <button
                type="button"
                onClick={() => !isDeletingGame && setShowDeleteModal(false)}
                title="Fechar (Esc)"
                style={{
                  position: 'absolute',
                  top: '16px',
                  right: '16px',
                  background: 'transparent',
                  border: 'none',
                  padding: '4px',
                  cursor: 'pointer',
                  color: 'rgba(255, 255, 255, 0.6)',
                  fontSize: '18px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transition: 'color 0.2s ease, filter 0.2s ease'
                }}
                onMouseOver={(e) => {
                  e.currentTarget.style.color = '#ff5252'
                  e.currentTarget.style.filter = 'drop-shadow(0 0 8px #ff5252)'
                }}
                onMouseOut={(e) => {
                  e.currentTarget.style.color = 'rgba(255, 255, 255, 0.6)'
                  e.currentTarget.style.filter = 'none'
                }}
              >
                <FontAwesomeIcon icon={faTimes} />
              </button>

              {/* Cabeçalho */}
              <div
                style={{ display: 'flex', alignItems: 'center', gap: '12px' }}
              >
                <div
                  style={{
                    width: '42px',
                    height: '42px',
                    borderRadius: '12px',
                    background: 'rgba(255, 82, 82, 0.12)',
                    border: '1px solid rgba(255, 82, 82, 0.3)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#ff5252',
                    fontSize: '20px',
                    flexShrink: 0
                  }}
                >
                  <FontAwesomeIcon icon={faTrashAlt} />
                </div>
                <div>
                  <h3
                    style={{
                      margin: 0,
                      fontSize: '18px',
                      fontWeight: '700',
                      color: '#fff'
                    }}
                  >
                    Deletar do Computador (Liberar Espaço)
                  </h3>
                  <div
                    style={{
                      fontSize: '13px',
                      color: 'rgba(255, 255, 255, 0.6)',
                      marginTop: '2px'
                    }}
                  >
                    {currentTitle}
                  </div>
                </div>
              </div>

              {/* Caminho da pasta que será excluída */}
              {effectiveInstallDirectory && (
                <div
                  style={{
                    background: 'rgba(0, 0, 0, 0.35)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: '8px',
                    padding: '10px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    fontSize: '12px',
                    color: '#cbd5e1',
                    wordBreak: 'break-all'
                  }}
                >
                  <FontAwesomeIcon
                    icon={faFolderOpen}
                    style={{ color: '#00ffff', flexShrink: 0 }}
                  />
                  <span>{effectiveInstallDirectory}</span>
                </div>
              )}

              {/* Alerta de Exclusão de Arquivos Físicos */}
              <div
                style={{
                  background: 'rgba(255, 82, 82, 0.08)',
                  border: '1px solid rgba(255, 82, 82, 0.25)',
                  borderRadius: '10px',
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                  fontSize: '13px',
                  color: '#ffb4b4',
                  lineHeight: '1.45'
                }}
              >
                <FontAwesomeIcon
                  icon={faExclamationTriangle}
                  style={{ color: '#ff5252', marginTop: '3px', flexShrink: 0 }}
                />
                <div>
                  <strong>Exclusão de arquivos físicos:</strong> Todos os
                  arquivos desta pasta serão excluídos do computador para
                  liberar espaço em disco. A capa personalizada, capa original e
                  todos os dados do jogo continuarão intactos na sua biblioteca
                  em repouso.
                </div>
              </div>

              {/* Banner de Proteção GhostShield */}
              <div
                style={{
                  background: 'rgba(16, 185, 129, 0.08)',
                  border: '1px solid rgba(16, 185, 129, 0.25)',
                  borderRadius: '10px',
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  fontSize: '13px',
                  color: '#6ee7b7',
                  lineHeight: '1.45'
                }}
              >
                <FontAwesomeIcon
                  icon={faShieldAlt}
                  style={{ color: '#10b981', fontSize: '16px', flexShrink: 0 }}
                />
                <div>
                  <strong>Proteção GhostShield Ativa:</strong> Seus saves,
                  perfis e progresso continuarão preservados com segurança no
                  GhostShield.
                </div>
              </div>

              {deleteError && (
                <div
                  style={{
                    color: '#ff5252',
                    fontSize: '12px',
                    background: 'rgba(255,0,0,0.1)',
                    padding: '8px 12px',
                    borderRadius: '6px'
                  }}
                >
                  {deleteError}
                </div>
              )}

              {/* Botões do Rodapé */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '12px',
                  marginTop: '6px'
                }}
              >
                <button
                  type="button"
                  disabled={isDeletingGame}
                  onClick={() => setShowDeleteModal(false)}
                  style={{
                    background: 'rgba(255, 255, 255, 0.06)',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    borderRadius: '8px',
                    padding: '10px 18px',
                    color: '#fff',
                    cursor: isDeletingGame ? 'not-allowed' : 'pointer',
                    fontSize: '13px',
                    fontWeight: '600',
                    transition: 'all 0.2s ease'
                  }}
                  onMouseOver={(e) => {
                    if (!isDeletingGame)
                      e.currentTarget.style.background =
                        'rgba(255, 255, 255, 0.12)'
                  }}
                  onMouseOut={(e) => {
                    if (!isDeletingGame)
                      e.currentTarget.style.background =
                        'rgba(255, 255, 255, 0.06)'
                  }}
                >
                  Cancelar
                </button>

                <button
                  type="button"
                  disabled={isDeletingGame}
                  onClick={handleDeleteGameConfirmed}
                  style={{
                    background: '#ff5252',
                    border: '1px solid #ff7373',
                    borderRadius: '8px',
                    padding: '10px 20px',
                    color: '#fff',
                    cursor: isDeletingGame ? 'wait' : 'pointer',
                    fontSize: '13px',
                    fontWeight: '700',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    boxShadow: '0 0 15px rgba(255, 82, 82, 0.4)',
                    transition: 'all 0.2s ease'
                  }}
                  onMouseOver={(e) => {
                    if (!isDeletingGame) {
                      e.currentTarget.style.background = '#ff3838'
                      e.currentTarget.style.boxShadow =
                        '0 0 22px rgba(255, 82, 82, 0.7)'
                    }
                  }}
                  onMouseOut={(e) => {
                    if (!isDeletingGame) {
                      e.currentTarget.style.background = '#ff5252'
                      e.currentTarget.style.boxShadow =
                        '0 0 15px rgba(255, 82, 82, 0.4)'
                    }
                  }}
                >
                  {isDeletingGame ? (
                    <>
                      <CircularProgress size={16} style={{ color: '#fff' }} />
                      <span>Deletando Arquivos...</span>
                    </>
                  ) : (
                    <>
                      <FontAwesomeIcon icon={faTrashAlt} />
                      <span>Deletar Arquivos do Disco</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Cabeçalho */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '10px',
            width: '100%'
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              minWidth: 0,
              flex: 1,
              marginRight: '16px'
            }}
          >
            <h2
              title={currentTitle}
              style={{
                fontSize: '22px',
                fontWeight: '700',
                color: '#fff',
                margin: 0,
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
            >
              {currentTitle} (Configurações)
            </h2>
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '18px',
              flexShrink: 0
            }}
          >
            {showNavArrows && (
              <div
                className="settings-nav-arrows"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  flexShrink: 0
                }}
              >
                <button
                  type="button"
                  onClick={handlePrevGame}
                  title="Jogo Anterior"
                  aria-label="Jogo Anterior"
                  className="dialog-close-button inline-settings-close-button"
                  style={{
                    position: 'relative',
                    top: 'auto',
                    right: 'auto',
                    background: 'transparent',
                    border: 'none',
                    outline: 'none',
                    boxShadow: 'none',
                    padding: 0,
                    overflow: 'visible',
                    width: '28px',
                    height: '28px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    flexShrink: 0
                  }}
                >
                  <NeonIcon kind="left" size={24} />
                </button>
                <button
                  type="button"
                  onClick={handleNextGame}
                  title="Próximo Jogo"
                  aria-label="Próximo Jogo"
                  className="dialog-close-button inline-settings-close-button"
                  style={{
                    position: 'relative',
                    top: 'auto',
                    right: 'auto',
                    background: 'transparent',
                    border: 'none',
                    outline: 'none',
                    boxShadow: 'none',
                    padding: 0,
                    overflow: 'visible',
                    width: '28px',
                    height: '28px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    flexShrink: 0
                  }}
                >
                  <NeonIcon kind="right" size={24} />
                </button>
              </div>
            )}
            <button
              type="button"
              aria-label="close"
              className="dialog-close-button inline-settings-close-button"
              onClick={onClose}
              style={{
                position: 'relative',
                top: 'auto',
                right: 'auto',
                background: 'transparent',
                backgroundColor: 'transparent',
                border: 'none',
                outline: 'none',
                boxShadow: 'none',
                padding: 0,
                overflow: 'visible',
                width: '28px',
                height: '28px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                flexShrink: 0
              }}
            >
              <NeonIcon kind="close" size={22} />
            </button>
          </div>
        </div>

        {/* Abas (configuráveis em Organizar Seções) */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            marginBottom: '14px',
            width: '100%',
            boxSizing: 'border-box',
            overflowX: 'auto'
          }}
        >
          {layout.tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTabId(tab.id)
                setIsCustomizing(false)
              }}
              style={{
                background: 'transparent',
                border: 'none',
                borderBottom:
                  !isCustomizing && activeTab?.id === tab.id
                    ? '2px solid #00e5ff'
                    : '2px solid transparent',
                color:
                  !isCustomizing && activeTab?.id === tab.id
                    ? '#00e5ff'
                    : 'rgba(255, 255, 255, 0.4)',
                padding: '8px 16px',
                fontSize: '13px',
                fontWeight: '700',
                cursor: 'pointer',
                textTransform: 'uppercase',
                transition: 'all 0.2s ease',
                outline: 'none',
                whiteSpace: 'nowrap'
              }}
              onMouseOver={(e) => {
                if (!(!isCustomizing && activeTab?.id === tab.id))
                  e.currentTarget.style.color = 'rgba(255, 255, 255, 0.8)'
              }}
              onMouseOut={(e) => {
                if (!(!isCustomizing && activeTab?.id === tab.id))
                  e.currentTarget.style.color = 'rgba(255, 255, 255, 0.4)'
              }}
            >
              {tab.name}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setIsCustomizing(true)}
            style={{
              background: 'transparent',
              border: 'none',
              borderBottom: isCustomizing
                ? '2px solid #00e5ff'
                : '2px solid transparent',
              color: isCustomizing ? '#00e5ff' : 'rgba(255, 255, 255, 0.4)',
              padding: '8px 16px',
              fontSize: '13px',
              fontWeight: '700',
              cursor: 'pointer',
              textTransform: 'uppercase',
              transition: 'all 0.2s ease',
              outline: 'none',
              whiteSpace: 'nowrap'
            }}
            onMouseOver={(e) => {
              if (!isCustomizing)
                e.currentTarget.style.color = 'rgba(255, 255, 255, 0.8)'
            }}
            onMouseOut={(e) => {
              if (!isCustomizing)
                e.currentTarget.style.color = 'rgba(255, 255, 255, 0.4)'
            }}
          >
            Organizar Seções
          </button>
        </div>

        {/* Área de rolagem para o conteúdo */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            paddingRight: '6px',
            display: 'flex',
            flexDirection: 'column',
            gap: '24px'
          }}
        >
          {isCustomizing ? (
            <SectionsOrganizer layout={layout} onChange={updateLayout} />
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '10px 12px',
                alignItems: 'start',
                paddingBottom: '10px'
              }}
            >
              {(() => {
                const renderedSections = (activeTab?.sections || [])
                  .filter((sec) => sec.visible)
                  .map((sec) => ({ sec, node: renderSection(sec.id) }))
                  .filter(
                    (
                      entry
                    ): entry is { sec: LayoutSection; node: React.ReactNode } =>
                      Boolean(entry.node)
                  )
                const orderedSections = distributeSectionsColumnMajor(
                  renderedSections.map((entry) => ({
                    ...entry,
                    width: entry.sec.width
                  }))
                )
                return orderedSections.map((entry) => (
                  <div
                    key={entry.sec.id}
                    style={{
                      gridColumn: entry.gridColumn,
                      minWidth: 0
                    }}
                  >
                    {entry.node}
                  </div>
                ))
              })()}
              {!(activeTab?.sections || []).some((sec) => sec.visible) && (
                <p
                  style={{
                    gridColumn: '1 / -1',
                    color: 'rgba(255, 255, 255, 0.45)',
                    fontSize: '14px',
                    textAlign: 'center',
                    margin: '24px 0'
                  }}
                >
                  Esta aba está vazia. Use &quot;Organizar Seções&quot; para
                  colocar itens nela.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </SettingsContext.Provider>
  )
}

function GameTitleInput({
  game,
  title,
  setTitle,
  isFocusedRef,
  onBlur
}: {
  game: GameInfo
  title: string
  setTitle: React.Dispatch<React.SetStateAction<string>>
  isFocusedRef: React.MutableRefObject<boolean>
  onBlur: () => void
}) {
  const titleRef = useRef(title)
  titleRef.current = title

  const gameRef = useRef(game)
  gameRef.current = game

  const getPersistedTitle = (target: GameInfo) => {
    const liveOverride =
      useGlobalState.getState().gameOverrides[target.app_name]
    return (
      liveOverride?.title ||
      target.overrides?.title ||
      target.title ||
      ''
    ).trim()
  }

  // Controla o último título já enviado ao backend para garantir salvamento único
  // (sem disparos duplicados entre blur e unmount, sem addNewApp nem refreshLibrary).
  const lastCommittedTitleRef = useRef<string>(getPersistedTitle(game))

  const commitTitle = useCallback(() => {
    const target = gameRef.current
    const finalTitle = titleRef.current.trim()
    if (!finalTitle) {
      const fallback = getPersistedTitle(target)
      if (fallback) setTitle(fallback)
      return
    }

    const currentPersisted = getPersistedTitle(target)
    if (
      finalTitle === lastCommittedTitleRef.current &&
      finalTitle === currentPersisted
    ) {
      return
    }

    lastCommittedTitleRef.current = finalTitle
    const overrideTitle =
      target.runner === 'sideload'
        ? finalTitle
        : finalTitle === target.title
          ? ''
          : finalTitle

    try {
      const prevOverrides = useGlobalState.getState().gameOverrides
      const existing = prevOverrides[target.app_name] || {}
      const nextOverride = {
        ...existing,
        title: overrideTitle,
        is_manual: true
      }
      const hasAnyField = Boolean(
        nextOverride.title ||
        nextOverride.art_cover ||
        nextOverride.art_square ||
        nextOverride.art_background ||
        nextOverride.version
      )
      const nextOverrides = { ...prevOverrides }
      if (hasAnyField) {
        nextOverrides[target.app_name] = nextOverride
      } else {
        delete nextOverrides[target.app_name]
      }
      useGlobalState.getState().setGameOverrides(nextOverrides)

      window.api.setGameMetadataOverride({
        appName: target.app_name,
        title: overrideTitle
      })
    } catch (err) {
      console.error('Error saving game title:', err)
    }
  }, [setTitle])

  useEffect(() => {
    return () => {
      commitTitle()
    }
  }, [commitTitle])

  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const LINE_HEIGHT_PX = 19
  const MAX_TEXTAREA_HEIGHT_PX = LINE_HEIGHT_PX * MAX_GAME_TITLE_LINES

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`
  }, [title, MAX_TEXTAREA_HEIGHT_PX])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      e.currentTarget.blur()
    }
  }

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = sanitizeEditableGameTitle(e.target.value)
    const prev = titleRef.current
    const el = e.currentTarget

    if (next.length > prev.length) {
      const measureFits = (candidate: string) => {
        el.value = candidate
        el.style.height = 'auto'
        return el.scrollHeight <= MAX_TEXTAREA_HEIGHT_PX + 2
      }

      if (!measureFits(next)) {
        // Digitação normal de 1 caractere além de 2 linhas: bloqueia sem apagar o fim
        if (next.length === prev.length + 1) {
          el.value = prev
          el.style.height = 'auto'
          el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`
          return
        }

        // Colagem longa: encaixa o maior prefixo que cabe exatamente em até 2 linhas
        let low = 0
        let high = next.length - 1
        let best = ''
        while (low <= high) {
          const mid = Math.floor((low + high) / 2)
          const candidate = next.slice(0, mid)
          if (measureFits(candidate)) {
            best = candidate
            low = mid + 1
          } else {
            high = mid - 1
          }
        }
        el.value = best
        el.style.height = 'auto'
        el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`
        if (best !== prev) {
          setTitle(best)
        }
        return
      }

      el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)}px`
    }

    setTitle(next)
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        padding: '9px 16px',
        background: 'rgba(0, 255, 255, 0.05)',
        border: '1px solid rgba(0, 255, 255, 0.3)',
        borderRadius: '10px',
        width: '100%',
        boxSizing: 'border-box'
      }}
    >
      {/* 
        - **Remoção de Bordas e Contornos (Visual Premium)**: O navegador/sistema ou a biblioteca global (Bulma) aplicavam por padrão um contorno verde arredondado de alta especificidade na caixa de edição ativa do texto. Para anular isso de forma definitiva e impecável, criamos uma regra CSS local com **especificidade ultra-alta** (`#root .inline-game-settings-container textarea.inline-title-input`) que redefine de forma forçada (`!important`) as propriedades `outline: none`, `border: none` e `box-shadow: none` em todos os estados de foco e interação (`:focus`, `:focus-visible` e `:active`) ao focar.
        - **Edição em Até 2 Linhas**: Suporta títulos completos (até 64 caracteres e no máximo 2 linhas visuais) sem quebrar o layout nem permitir 3ª linha.
      */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
        #root .inline-game-settings-container .inline-title-input,
        #root .inline-game-settings-container .inline-title-input:focus,
        #root .inline-game-settings-container .inline-title-input:focus-visible,
        #root .inline-game-settings-container .inline-title-input:active {
          outline: none !important;
          border: none !important;
          box-shadow: none !important;
        }
      `
        }}
      />
      <TitleIcon
        style={{ color: '#00ffff', fontSize: '24px', flexShrink: 0 }}
      />
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          minWidth: 0
        }}
      >
        <span
          style={{
            color: 'rgba(255, 255, 255, 0.5)',
            fontSize: '11px',
            fontWeight: '500',
            fontFamily: 'inherit',
            lineHeight: '1.2',
            marginBottom: '2px',
            userSelect: 'none'
          }}
        >
          Nome de jogo
        </span>
        <textarea
          ref={textareaRef}
          autoFocus
          rows={1}
          className="inline-title-input"
          value={title}
          onChange={handleChange}
          onFocus={(e) => {
            isFocusedRef.current = true
            const len = e.currentTarget.value.length
            e.currentTarget.setSelectionRange(len, len)
          }}
          onBlur={() => {
            isFocusedRef.current = false
            commitTitle()
            onBlur()
          }}
          onKeyDown={handleKeyDown}
          maxLength={MAX_GAME_TITLE_LENGTH}
          style={{
            background: 'transparent',
            border: 'none',
            outline: 'none',
            boxShadow: 'none',
            color: '#fff',
            fontSize: '14px',
            fontWeight: '500',
            fontFamily: 'inherit',
            lineHeight: `${LINE_HEIGHT_PX}px`,
            width: '100%',
            padding: 0,
            margin: 0,
            resize: 'none',
            overflow: 'hidden',
            maxHeight: `${MAX_TEXTAREA_HEIGHT_PX}px`,
            wordBreak: 'break-word'
          }}
          placeholder="Digite o nome..."
        />
      </div>
    </div>
  )
}

function ActionButton({
  icon,
  label,
  onClick,
  danger,
  steamBrandColor,
  maxLines,
  tooltip
}: {
  icon: React.ReactNode
  label: string
  onClick: () => void
  danger?: boolean
  steamBrandColor?: boolean
  maxLines?: number
  tooltip?: string
}) {
  const [hovered, setHovered] = useState(false)

  const getHoverBg = () => {
    if (steamBrandColor) return 'rgba(102, 192, 244, 0.12)'
    return 'rgba(255, 255, 255, 0.08)'
  }

  const getHoverBorder = () => {
    if (steamBrandColor) return '1px solid rgba(102, 192, 244, 0.4)'
    return '1px solid rgba(255, 255, 255, 0.15)'
  }

  const getHoverColor = () => {
    if (danger) return '#ff5252'
    if (steamBrandColor) return '#66c0f4'
    return '#00ffff'
  }

  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      title={tooltip}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        padding: maxLines ? '9px 16px' : '9px 48px 9px 16px',
        background: hovered ? getHoverBg() : 'rgba(255, 255, 255, 0.05)',
        border: hovered
          ? getHoverBorder()
          : '1px solid rgba(255, 255, 255, 0.1)',
        borderRadius: '10px',
        color: hovered ? getHoverColor() : 'rgba(255, 255, 255, 0.8)',
        fontSize: '14px',
        fontWeight: '500',
        cursor: 'pointer',
        transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
        textAlign: 'left',
        width: '100%',
        boxSizing: 'border-box'
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: '24px',
          height: '24px',
          flexShrink: 0,
          fontSize: '20px',
          opacity: hovered ? 1 : 0.7,
          transition: 'opacity 0.2s ease',
          color: hovered
            ? getHoverColor()
            : steamBrandColor
              ? '#66c0f4'
              : 'rgba(255, 255, 255, 0.7)'
        }}
      >
        {icon}
      </div>
      <span
        style={{
          transition: 'color 0.2s ease',
          ...(maxLines
            ? {
                display: '-webkit-box',
                WebkitLineClamp: maxLines,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                lineHeight: 1.35,
                wordBreak: 'break-word'
              }
            : {})
        }}
      >
        {label}
      </span>
    </button>
  )
}
