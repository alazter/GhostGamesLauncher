import React, {
  useState,
  useEffect,
  useContext,
  useRef,
  useMemo,
  useCallback
} from 'react'
import { NavLink } from 'react-router-dom'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faTimes,
  faGlobe,
  faShieldAlt,
  faTrashAlt,
  faExclamationTriangle,
  faFolderOpen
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
import { GameInfo } from 'common/types'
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
import {
  sideloadLibrary,
  gameOverridesStore,
  configStore
} from 'frontend/helpers/electronStores'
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
  Visibility as EyeIcon,
  VisibilityOff as EyeOffIcon,
  Terminal as TerminalIcon,
  Title as TitleIcon,
  Security as SecurityIcon,
  DriveFileMove as DriveFileMoveIcon
} from '@mui/icons-material'

// Componentes Globais do Heroic
import ContextProvider from 'frontend/state/ContextProvider'
import useGlobalState from 'frontend/state/GlobalStateV2'
import UninstallModal from 'frontend/components/UI/UninstallModal'
import GameVersionBadge from './GameVersionBadge'
import GhostShieldSaveManager from 'frontend/components/UI/GhostShieldSaveManager'
import MoveGameModal from './MoveGameModal'
import { isPirateOrNonOfficialGame } from 'frontend/helpers/customStoreFiltering'
import {
  collectCandidateInstallDirectories,
  resolveGameRootInstallDirectory,
  sanitizeInstallPathString
} from 'common/gameInstallDirectory'

interface Props {
  game: GameInfo
  onClose: () => void
}

interface ActionItem {
  id: string
  name: string
  iconKey: string
  isVisible: boolean
}

const DEFAULT_ACTIONS: ActionItem[] = [
  { id: 'rename', name: 'Nome de jogo', iconKey: 'rename', isVisible: true },
  {
    id: 'edit-cover',
    name: 'Editar capa do jogo',
    iconKey: 'edit',
    isVisible: true
  },
  {
    id: 'shortcut',
    name: 'Adicionar atalho',
    iconKey: 'shortcut',
    isVisible: true
  },
  {
    id: 'browse',
    name: 'Navegar pelos arquivos',
    iconKey: 'browse',
    isVisible: true
  },
  {
    id: 'move-install',
    name: 'Mover Jogo de HD',
    iconKey: 'move-install',
    isVisible: true
  },
  {
    id: 'categories',
    name: 'Categorias',
    iconKey: 'categories',
    isVisible: true
  },
  { id: 'saves', name: 'GhostShield Saves', iconKey: 'saves', isVisible: true },
  {
    id: 'steam',
    name: 'Adicionar ao Steam',
    iconKey: 'steam',
    isVisible: true
  },
  { id: 'logs', name: 'Logs detalhados', iconKey: 'logs', isVisible: true },
  {
    id: 'uninstall',
    name: 'Desinstalar',
    iconKey: 'uninstall',
    isVisible: true
  },
  {
    id: 'delete-game',
    name: 'Deletar do Computador',
    iconKey: 'delete-game',
    isVisible: true
  }
]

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
    ;(configStore as any).set('backup.lastModified', Date.now())
    window.dispatchEvent(new Event('backupStateChanged'))

    if (updatedGame.title) {
      const overrides = gameOverridesStore.get('overrides', {})
      const currentOverride = overrides[updatedGame.app_name] || {}
      const newCover =
        updatedGame.art_cover !== undefined
          ? updatedGame.art_cover
          : currentOverride.art_cover || ''
      const newSquare =
        updatedGame.art_square !== undefined
          ? updatedGame.art_square
          : currentOverride.art_square || ''
      const newTitle = updatedGame.title || currentOverride.title || ''

      if (!newTitle && !newCover && !newSquare) {
        delete overrides[updatedGame.app_name]
      } else {
        overrides[updatedGame.app_name] = {
          ...currentOverride,
          title: newTitle,
          art_cover: newCover,
          art_square: newSquare
        }
      }
      gameOverridesStore.set('overrides', overrides)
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
    const overrides = gameOverridesStore.get('overrides', {})
    const currentOverride = overrides[appName] || {}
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

    if (!targetTitle && !targetCover && !targetSquare) {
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
    gameOverridesStore.set('overrides', overrides)
    useGlobalState.getState().setGameOverrides(overrides)
    ;(configStore as any).set('backup.lastModified', Date.now())
    window.dispatchEvent(new Event('backupStateChanged'))
  } catch (err) {
    console.error('Error syncing frontend overrides:', err)
  }
}

export default function InlineGameSettings({ game, onClose }: Props) {
  const { t, i18n } = useTranslation('gamepage')
  const { showDialogModal, refreshLibrary } = useContext(ContextProvider)
  const { openGameCategoriesModal, gameOverrides } = useGlobalState.keys(
    'openGameCategoriesModal',
    'gameOverrides'
  )
  const gameOverride = gameOverrides[game.app_name]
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

  const getInitialTitle = () => {
    if (game.runner === 'sideload') {
      return game.title
    }
    return game.overrides?.title || game.title
  }

  const [currentTitle, setCurrentTitle] = useState(getInitialTitle())
  const isFocusedTitle = useRef(false)

  useEffect(() => {
    if (!isFocusedTitle.current) {
      setCurrentTitle(getInitialTitle())
    }
  }, [game])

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

  // Customização da aba de ações
  const [isCustomizing, setIsCustomizing] = useState<boolean>(false)
  const [actions, setActions] = useState<ActionItem[]>(() => {
    const saved = localStorage.getItem('heroic_inline_settings_actions')
    if (saved) {
      try {
        let parsed = JSON.parse(saved) as ActionItem[]
        parsed = parsed.map((act) => {
          if (act.id === 'edit') {
            return { ...act, id: 'edit-cover', name: 'Editar capa do jogo' }
          }
          return act
        })
        const validIds = new Set(DEFAULT_ACTIONS.map((a) => a.id))
        const seenIds = new Set<string>()
        const uniqueParsed: ActionItem[] = []
        for (const act of parsed) {
          if (validIds.has(act.id) && !seenIds.has(act.id)) {
            seenIds.add(act.id)
            uniqueParsed.push(act)
          }
        }
        const missing = DEFAULT_ACTIONS.filter((a) => !seenIds.has(a.id))
        return [...uniqueParsed, ...missing]
      } catch (err) {
        console.error('Error parsing inline settings actions:', err)
      }
    }
    return DEFAULT_ACTIONS
  })

  // Persistir ordem e visibilidade das ações do grid
  useEffect(() => {
    localStorage.setItem(
      'heroic_inline_settings_actions',
      JSON.stringify(actions)
    )
  }, [actions])

  // Drag and drop para ordenação das ações
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null)
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)

  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIndex(index)
    e.dataTransfer.effectAllowed = 'move'
  }

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault()
    if (hoveredIndex !== index) {
      setHoveredIndex(index)
    }
  }

  const handleDrop = (e: React.DragEvent, targetIndex: number) => {
    e.preventDefault()
    if (draggedIndex === null || draggedIndex === targetIndex) return

    const newActions = [...actions]
    const temp = newActions[draggedIndex]
    newActions[draggedIndex] = newActions[targetIndex]
    newActions[targetIndex] = temp
    setActions(newActions)
  }

  const handleDragEnd = () => {
    setDraggedIndex(null)
    setHoveredIndex(null)
  }

  const toggleActionVisibility = (index: number) => {
    const newActions = [...actions]
    newActions[index].isVisible = !newActions[index].isVisible
    setActions(newActions)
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
          title: game.title,
          art_cover: '',
          art_square: ''
        })
      } else {
        syncFrontendStoreForOverride(
          game.app_name,
          game.overrides?.title || '',
          '',
          ''
        )

        window.api.setGameMetadataOverride({
          appName: game.app_name,
          title: game.overrides?.title || '',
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

      if (refreshLibrary) {
        await refreshLibrary({
          library: game.runner,
          runInBackground: true,
          checkForUpdates: true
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
            key="rename"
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

  const renderCustomizerButton = (act: ActionItem, idx: number) => {
    const isDanger = act.id === 'uninstall' || act.id === 'delete-game'
    let isSteamBrand = false
    if (act.id === 'steam') isSteamBrand = addedToSteam
    else if (act.id === 'logs') isSteamBrand = verboseLogs
    else if (act.id === 'shortcut') isSteamBrand = hasShortcuts
    else if (act.id === 'move-install') isSteamBrand = true

    let iconNode = null
    if (act.id === 'rename') iconNode = <TitleIcon />
    else if (act.id === 'edit-cover') iconNode = <ImageIcon />
    else if (act.id === 'shortcut') iconNode = <ShortcutIcon />
    else if (act.id === 'browse') iconNode = <FolderIcon />
    else if (act.id === 'move-install') iconNode = <DriveFileMoveIcon />
    else if (act.id === 'categories') iconNode = <FormatListBulletedIcon />
    else if (act.id === 'saves')
      iconNode = <FontAwesomeIcon icon={faShieldAlt} />
    else if (act.id === 'steam') iconNode = <FontAwesomeIcon icon={faSteam} />
    else if (act.id === 'logs') iconNode = <TerminalIcon />
    else if (act.id === 'uninstall') iconNode = <DeleteIcon />
    else if (act.id === 'delete-game')
      iconNode = <FontAwesomeIcon icon={faTrashAlt} />

    const isHoveredTarget = hoveredIndex === idx && draggedIndex !== idx

    return (
      <div
        key={act.id}
        draggable
        onDragStart={(e) => handleDragStart(e, idx)}
        onDragOver={(e) => handleDragOver(e, idx)}
        onDrop={(e) => handleDrop(e, idx)}
        onDragEnd={handleDragEnd}
        onClick={() => toggleActionVisibility(idx)}
        style={{
          position: 'relative',
          cursor: 'grab',
          width: '100%',
          boxSizing: 'border-box',
          opacity: act.isVisible ? (draggedIndex === idx ? 0.4 : 1) : 0.25,
          transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
          transform: isHoveredTarget ? 'scale(1.02)' : 'scale(1)',
          outline: isHoveredTarget
            ? '2px dashed #00ffff'
            : '2px dashed transparent',
          outlineOffset: '-2px',
          borderRadius: '10px'
        }}
      >
        <ActionButton
          icon={iconNode}
          label={
            act.id === 'rename'
              ? 'Nome de jogo'
              : act.id === 'edit-cover' && game.runner === 'sideload'
                ? t('button.sideload.edit-cover', 'Editar capa do jogo')
                : t(`button.${act.id}`, act.name)
          }
          onClick={() => {}} // Clique gerenciado pela div pai
          danger={isDanger}
          steamBrandColor={isSteamBrand}
        />
        {/* Indicador de olho vetorizado perfeitamente alinhado e centralizado no canto superior direito */}
        <div
          style={{
            position: 'absolute',
            top: '50%',
            transform: 'translateY(-50%)',
            right: '16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: act.isVisible ? '#00ffff' : 'rgba(255, 255, 255, 0.4)',
            background: 'rgba(0, 0, 0, 0.5)',
            borderRadius: '50%',
            width: '22px',
            height: '22px',
            pointerEvents: 'none',
            userSelect: 'none',
            border: act.isVisible
              ? '1px solid rgba(0, 255, 255, 0.25)'
              : '1px solid rgba(255, 255, 255, 0.08)',
            boxShadow: '0 2px 6px rgba(0,0,0,0.3)',
            zIndex: 10
          }}
        >
          {act.isVisible ? (
            <EyeIcon style={{ fontSize: '13px' }} />
          ) : (
            <EyeOffIcon style={{ fontSize: '13px' }} />
          )}
        </div>
      </div>
    )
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
                    title: game.overrides?.title || game.title,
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
                    game.overrides?.title || game.title || '',
                    finalCover,
                    finalSquare
                  )

                  window.api.setGameMetadataOverride({
                    appName: game.app_name,
                    title: game.overrides?.title || game.title || '',
                    art_cover: finalCover,
                    art_square: finalSquare
                  })
                }

                if (refreshLibrary) {
                  await refreshLibrary({
                    library: game.runner,
                    runInBackground: true,
                    checkForUpdates: true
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
            marginBottom: '16px',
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
            {(isPirateGame || game.runner === 'sideload') && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  flexShrink: 0
                }}
              >
                {isPirateGame && <GameVersionBadge game={game} />}
                <button
                  onClick={() => setShowSaveManager(true)}
                  title="Gerenciar Saves GhostShield (Auto-Backup, Snapshots e Restauração)"
                  style={{
                    background: 'rgba(0, 255, 255, 0.1)',
                    border: '1px solid rgba(0, 255, 255, 0.35)',
                    borderRadius: '8px',
                    padding: '4px 12px',
                    color: '#00ffff',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    transition: 'all 0.2s ease',
                    outline: 'none',
                    boxShadow: '0 0 10px rgba(0, 255, 255, 0.15)',
                    flexShrink: 0
                  }}
                  onMouseOver={(e) => {
                    e.currentTarget.style.background = 'rgba(0, 255, 255, 0.22)'
                    e.currentTarget.style.borderColor = '#00ffff'
                    e.currentTarget.style.boxShadow =
                      '0 0 16px rgba(0, 255, 255, 0.35)'
                  }}
                  onMouseOut={(e) => {
                    e.currentTarget.style.background = 'rgba(0, 255, 255, 0.1)'
                    e.currentTarget.style.borderColor =
                      'rgba(0, 255, 255, 0.35)'
                    e.currentTarget.style.boxShadow =
                      '0 0 10px rgba(0, 255, 255, 0.15)'
                  }}
                >
                  <FontAwesomeIcon icon={faShieldAlt} /> Saves
                </button>
              </div>
            )}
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
                  onClick={handlePrevGame}
                  title="Jogo Anterior"
                  style={{
                    background: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: '50%',
                    width: '32px',
                    height: '32px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#fff',
                    cursor: 'pointer',
                    fontSize: '16px',
                    lineHeight: 1,
                    transition: 'all 0.2s',
                    outline: 'none',
                    flexShrink: 0
                  }}
                  onMouseOver={(e) => {
                    e.currentTarget.style.background =
                      'rgba(255, 255, 255, 0.15)'
                    e.currentTarget.style.borderColor =
                      'rgba(255, 255, 255, 0.3)'
                  }}
                  onMouseOut={(e) => {
                    e.currentTarget.style.background =
                      'rgba(255, 255, 255, 0.05)'
                    e.currentTarget.style.borderColor =
                      'rgba(255, 255, 255, 0.1)'
                  }}
                >
                  &lt;
                </button>
                <button
                  onClick={handleNextGame}
                  title="Próximo Jogo"
                  style={{
                    background: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: '50%',
                    width: '32px',
                    height: '32px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#fff',
                    cursor: 'pointer',
                    fontSize: '16px',
                    lineHeight: 1,
                    transition: 'all 0.2s',
                    outline: 'none',
                    flexShrink: 0
                  }}
                  onMouseOver={(e) => {
                    e.currentTarget.style.background =
                      'rgba(255, 255, 255, 0.15)'
                    e.currentTarget.style.borderColor =
                      'rgba(255, 255, 255, 0.3)'
                  }}
                  onMouseOut={(e) => {
                    e.currentTarget.style.background =
                      'rgba(255, 255, 255, 0.05)'
                    e.currentTarget.style.borderColor =
                      'rgba(255, 255, 255, 0.1)'
                  }}
                >
                  &gt;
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
                width: '28px',
                height: '28px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                flexShrink: 0
              }}
            >
              <FontAwesomeIcon icon={faTimes} style={{ fontSize: '18px' }} />
            </button>
          </div>
        </div>

        {/* Abas e Personalizar */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            marginBottom: '24px',
            width: '100%',
            boxSizing: 'border-box'
          }}
        >
          <button
            type="button"
            onClick={() => setIsCustomizing(false)}
            style={{
              background: 'transparent',
              border: 'none',
              borderBottom: !isCustomizing
                ? '2px solid #00e5ff'
                : '2px solid transparent',
              color: !isCustomizing ? '#00e5ff' : 'rgba(255, 255, 255, 0.4)',
              padding: '8px 16px',
              fontSize: '13px',
              fontWeight: '700',
              cursor: 'pointer',
              textTransform: 'uppercase',
              transition: 'all 0.2s ease',
              outline: 'none'
            }}
            onMouseOver={(e) => {
              if (isCustomizing)
                e.currentTarget.style.color = 'rgba(255, 255, 255, 0.8)'
            }}
            onMouseOut={(e) => {
              if (isCustomizing)
                e.currentTarget.style.color = 'rgba(255, 255, 255, 0.4)'
            }}
          >
            Avançado
          </button>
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
              outline: 'none'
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
            /* TELA DE CUSTOMIZAÇÃO ALINHADA 100% COM A ESTÉTICA REAL */
            <div
              style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
            >
              <p
                style={{
                  fontSize: '14px',
                  color: 'rgba(255, 255, 255, 0.6)',
                  marginBottom: '12px',
                  lineHeight: '1.4'
                }}
              >
                Arraste os botões para reordená-los. Clique em qualquer um deles
                para alternar sua visibilidade na página principal (botões
                ocultos ficam opacos).
              </p>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '12px'
                }}
              >
                {actions.map((act, idx) => renderCustomizerButton(act, idx))}
              </div>
            </div>
          ) : (
            /* RENDEREIZAÇÃO DAS SEÇÕES ORDENADAS E VISÍVEIS */
            <>
              {/* AÇÕES DO JOGO (CUSTOMIZÁVEL) */}
              <div>
                <h3 style={sectionHeaderStyle}>Ações do Jogo</h3>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: '12px'
                  }}
                >
                  {actions
                    .filter((act) => act.isVisible)
                    .map((act) => renderActionButton(act.id))}
                </div>
              </div>

              {/* Executável Alternativo (Selecionar Executável) */}
              <AlternativeExe />

              {/* Executável para Sideloaded Games */}
              {game.runner === 'sideload' &&
                game.install?.platform !== 'Browser' && (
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
                          Instead, <NavLink to={'/login'}>log into</NavLink> the
                          store, look for the game in your library, open the
                          installation dialog, and click the &quot;Import
                          Game&quot; button
                        </Trans>
                      </div>
                    </InfoBox>
                    <div style={{ gridColumn: '1 / -1' }}>
                      <PathSelectionBox
                        type="file"
                        onPathChange={handleSideloadExeChange}
                        path={sideloadExe}
                        placeholder={t(
                          'sideload.info.exe',
                          'Select Executable'
                        )}
                        pathDialogTitle={t(
                          'box.sideload.exe',
                          'Select Executable'
                        )}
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
                  </div>
                )}

              {/* Argumentos */}
              <div>
                <LauncherArgs />
              </div>

              {/* Scripts e Softwares */}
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

              {/* Variáveis de Ambiente */}
              <div style={{ paddingBottom: '10px' }}>
                <EnvVariablesTable />
              </div>
            </>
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
  const { t: _t } = useTranslation('gamepage')
  const { refreshLibrary } = useContext(ContextProvider)

  // Mantém a referência do título mais recente para salvamento imediato no unmount
  const titleRef = useRef(title)
  useEffect(() => {
    titleRef.current = title
  }, [title])

  useEffect(() => {
    return () => {
      const finalTitle = titleRef.current.trim()
      const currentTitle =
        game.runner === 'sideload'
          ? game.title
          : game.overrides?.title || game.title
      if (finalTitle && finalTitle !== currentTitle) {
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
              title: finalTitle,
              install: {
                ...game.install,
                executable: game.install?.executable || '',
                platform: game.install?.platform || 'windows',
                is_dlc: false
              },
              art_cover: game.art_cover || '',
              is_installed: game.accountProvider
                ? Boolean(game.is_installed && hasExecutable)
                : Boolean(game.is_installed),
              art_square: game.art_square || '',
              canRunOffline: true,
              browserUrl: game.browserUrl || '',
              customUserAgent: game.customUserAgent || '',
              launchFullScreen: game.launchFullScreen || false
            }

            syncFrontendStoreForSideload(updatedGame)

            const curOverrides = gameOverridesStore.get('overrides', {})
            const existing = curOverrides[game.app_name] || {}
            const curCover =
              existing.art_cover || game.overrides?.art_cover || ''
            const curSquare =
              existing.art_square || game.overrides?.art_square || ''

            window.api.addNewApp(updatedGame)
            window.api.setGameMetadataOverride({
              appName: game.app_name,
              title: finalTitle,
              art_cover: curCover,
              art_square: curSquare
            })
          } else {
            const curOverrides = gameOverridesStore.get('overrides', {})
            const existing = curOverrides[game.app_name] || {}
            const curCover =
              existing.art_cover || game.overrides?.art_cover || ''
            const curSquare =
              existing.art_square || game.overrides?.art_square || ''

            syncFrontendStoreForOverride(
              game.app_name,
              finalTitle === game.title ? '' : finalTitle,
              curCover,
              curSquare
            )

            window.api.setGameMetadataOverride({
              appName: game.app_name,
              title: finalTitle === game.title ? '' : finalTitle,
              art_cover: curCover,
              art_square: curSquare
            })
          }
          if (refreshLibrary) {
            refreshLibrary({
              library: game.runner,
              runInBackground: true,
              checkForUpdates: true
            })
          }
        } catch (err) {
          console.error('Error saving game title on unmount:', err)
        }
      }
    }
  }, [game, refreshLibrary])

  // Efeito para salvamento automático com debounce de 350ms
  useEffect(() => {
    const currentTitle =
      game.runner === 'sideload'
        ? game.title
        : game.overrides?.title || game.title
    if (title === currentTitle) return

    const trimmedTitle = title.trim()
    if (!trimmedTitle) return

    const delayDebounceFn = setTimeout(async () => {
      try {
        const curOverrides = gameOverridesStore.get('overrides', {})
        const existing = curOverrides[game.app_name] || {}
        const curCover = existing.art_cover || game.overrides?.art_cover || ''
        const curSquare =
          existing.art_square || game.overrides?.art_square || ''

        if (game.runner === 'sideload') {
          // Para sideload, atualizamos o título no banco de dados do sideload
          const hasExecutable = Boolean(
            game.install?.executable &&
            game.install.executable.trim().length > 0
          )
          const updatedGame: GameInfo = {
            ...game,
            runner: 'sideload',
            app_name: game.app_name,
            title: trimmedTitle,
            install: {
              ...game.install,
              executable: game.install?.executable || '',
              platform: game.install?.platform || 'windows',
              is_dlc: false
            },
            art_cover: curCover || game.art_cover || '',
            is_installed: game.accountProvider
              ? Boolean(game.is_installed && hasExecutable)
              : Boolean(game.is_installed),
            art_square: curSquare || game.art_square || '',
            canRunOffline: true,
            browserUrl: game.browserUrl || '',
            customUserAgent: game.customUserAgent || '',
            launchFullScreen: game.launchFullScreen || false
          }

          syncFrontendStoreForSideload(updatedGame)

          await window.api.addNewApp(updatedGame)
          // Também atualizamos no sistema de overrides do Heroic para garantir sincronia em todo o app
          window.api.setGameMetadataOverride({
            appName: game.app_name,
            title: trimmedTitle,
            art_cover: curCover,
            art_square: curSquare
          })
        } else {
          // Para outros runners, usamos o sistema de overrides padrão do Heroic
          syncFrontendStoreForOverride(
            game.app_name,
            trimmedTitle === game.title ? '' : trimmedTitle,
            curCover,
            curSquare
          )

          window.api.setGameMetadataOverride({
            appName: game.app_name,
            title: trimmedTitle === game.title ? '' : trimmedTitle,
            art_cover: curCover,
            art_square: curSquare
          })
        }

        if (refreshLibrary) {
          await refreshLibrary({
            library: game.runner,
            runInBackground: true,
            checkForUpdates: true
          })
        }
      } catch (err) {
        console.error('Error saving game title:', err)
      }
    }, 350) // Debounce de 350ms

    return () => clearTimeout(delayDebounceFn)
  }, [title, game, refreshLibrary])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur()
    }
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        padding: '12px 16px',
        background: 'rgba(0, 255, 255, 0.05)',
        border: '1px solid rgba(0, 255, 255, 0.3)',
        borderRadius: '10px',
        width: '100%',
        boxSizing: 'border-box'
      }}
    >
      {/* 
        - **Remoção de Bordas e Contornos (Visual Premium)**: O navegador/sistema ou a biblioteca global (Bulma) aplicavam por padrão um contorno verde arredondado de alta especificidade na caixa de edição ativa do texto. Para anular isso de forma definitiva e impecável, criamos uma regra CSS local com **especificidade ultra-alta** (`#root .inline-game-settings-container input.inline-title-input`) que redefine de forma forçada (`!important`) as propriedades `outline: none`, `border: none` e `box-shadow: none` em todos os estados de foco e interação (`:focus`, `:focus-visible` e `:active`) ao focar, deixando a edição com um visual premium, limpo, totalmente desobstruído e perfeitamente integrado à estética original do Heroic.
        - **Sincronização de Altura e Padding (Sem Desvio de Layout)**: Anteriormente, a caixa de input possuía uma altura fixa e padding de tamanho diferente em comparação com os botões normais (`ActionButton`), o que causava uma mudança de tamanho (encolhimento) visual desagradável ao alternar para o modo de edição. Corrigimos isso igualando o padding do container de input exatamente com o do botão (`padding: 12px 16px`) e eliminando a altura fixa (`height: 46px`). Agora ambos possuem as mesmas dimensões dinâmicas exatas, mantendo a estabilidade de layout perfeita ao clicar.
      */}
      <style
        dangerouslySetInnerHTML={{
          __html: `
        #root .inline-game-settings-container input.inline-title-input,
        #root .inline-game-settings-container input.inline-title-input:focus,
        #root .inline-game-settings-container input.inline-title-input:focus-visible,
        #root .inline-game-settings-container input.inline-title-input:active {
          outline: none !important;
          border: none !important;
          box-shadow: none !important;
        }
      `
        }}
      />
      <TitleIcon
        style={{ color: '#00ffff', fontSize: '24px', marginRight: '12px' }}
      />
      <span
        style={{
          color: 'rgba(255, 255, 255, 0.5)',
          fontSize: '14px',
          fontWeight: '500',
          fontFamily: 'inherit',
          lineHeight: 'inherit',
          marginRight: 0,
          whiteSpace: 'pre',
          userSelect: 'none'
        }}
      >
        Nome de jogo:{' '}
      </span>
      <input
        autoFocus
        className="inline-title-input"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onFocus={() => {
          isFocusedRef.current = true
        }}
        onBlur={() => {
          isFocusedRef.current = false
          onBlur()
        }}
        onKeyDown={handleKeyDown}
        maxLength={40}
        style={{
          background: 'transparent',
          border: 'none',
          outline: 'none',
          boxShadow: 'none',
          color: '#fff',
          fontSize: '14px',
          fontWeight: '500',
          fontFamily: 'inherit',
          lineHeight: 'inherit',
          width: '100%',
          padding: 0,
          margin: 0
        }}
        placeholder="Digite o nome..."
      />
    </div>
  )
}

function ActionButton({
  icon,
  label,
  onClick,
  danger,
  steamBrandColor
}: {
  icon: React.ReactNode
  label: string
  onClick: () => void
  danger?: boolean
  steamBrandColor?: boolean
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
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        padding: '12px 48px 12px 16px',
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
      <span style={{ transition: 'color 0.2s ease' }}>{label}</span>
    </button>
  )
}
