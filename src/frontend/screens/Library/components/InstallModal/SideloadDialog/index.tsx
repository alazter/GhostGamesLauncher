import './index.scss'
import short from 'short-uuid'
import {
  faSpinner,
  faSearch,
  faTimes,
  faTrash,
  faCheck,
  faBan,
  faFileAlt,
  faSyncAlt
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  InstallPlatform,
  WineInstallation,
  GameInfo,
  GameCandidate
} from 'common/types'
import {
  MAX_GAME_TITLE_LENGTH,
  sanitizeEditableGameTitle
} from 'common/gameTitleDisplay'
import {
  CachedImage,
  TextInputField,
  PathSelectionBox,
  ToggleSwitch,
  InfoBox,
  SteamGridDBPicker,
  WarningMessage,
  SelectField
} from 'frontend/components/UI'
import { Box, MenuItem } from '@mui/material'
import { DEFAULT_GHOST_CUSTOM_STORES } from 'frontend/helpers/defaultCustomStores'
import { CustomStore } from 'frontend/types'
import { DialogContent } from 'frontend/components/UI/Dialog'
import {
  getGameInfo,
  getGameSettings,
  removeSpecialcharacters,
  writeConfig
} from 'frontend/helpers'
import {
  tryRestoreArchivedDataForGame,
  getArchivedGameData
} from 'frontend/helpers/archivedGameData'
import React, { useCallback, useContext, useEffect, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { AvailablePlatforms } from '..'
import fallbackImage from 'frontend/assets/heroic_card.jpg'
import ContextProvider from 'frontend/state/ContextProvider'
import classNames from 'classnames'
import axios from 'axios'
import { NavLink, useNavigate } from 'react-router-dom'

type Props = {
  availablePlatforms: AvailablePlatforms
  winePrefix: string
  setWinePrefix?: (prefix: string) => void
  wineVersion: WineInstallation | undefined
  crossoverBottle?: string
  children: React.ReactNode
  platformToInstall: InstallPlatform
  backdropClick: () => void
  appName?: string
  initialSgdbTarget?: 'cover' | 'square' | null
  title?: string
  setTitle?: (title: string) => void
}

export default function SideloadDialog({
  availablePlatforms,
  backdropClick,
  winePrefix,
  setWinePrefix,
  wineVersion,
  crossoverBottle,
  platformToInstall,
  children,
  appName,
  initialSgdbTarget = null,
  title: initialTitle,
  setTitle: setExternalTitle
}: Props) {
  const { t, i18n } = useTranslation(['gamepage', 'translation'])
  const [title, setTitleState] = useState<string>(
    initialTitle || t('sideload.field.title', 'Title')
  )
  const setTitle = (val: string) => {
    setTitleState(val)
    if (setExternalTitle) setExternalTitle(val)
  }
  const [selectedExe, setSelectedExe] = useState('')
  const [gameUrl, setGameUrl] = useState('')
  const [customUserAgent, setCustomUserAgent] = useState('')
  const [launchFullScreen, setLaunchFullScreen] = useState(false)
  const [imageUrl, setImageUrl] = useState('')
  const [heroUrl, setHeroUrl] = useState('')
  const [searching, setSearching] = useState(false)
  const [imageLoading, setImageLoading] = useState(false)
  const [app_name, setApp_name] = useState(appName ?? '')
  const [runningSetup, setRunningSetup] = useState(false)
  const [gameInfo, setGameInfo] = useState<Partial<GameInfo>>({})
  const [addingApp, setAddingApp] = useState(false)
  const [sgdbTarget, setSgdbTarget] = useState<'cover' | 'square' | null>(
    initialSgdbTarget
  )
  const [hasSgdbKey, setHasSgdbKey] = useState(false)
  const [launcherArgs, setLauncherArgs] = useState('')
  const [launcherArgsError, setLauncherArgsError] = useState('')
  const editMode = Boolean(appName)

  const [customStores] = useState<CustomStore[]>(() => {
    try {
      const saved = localStorage.getItem('heroic_custom_stores')
      return saved
        ? (JSON.parse(saved) as CustomStore[])
        : DEFAULT_GHOST_CUSTOM_STORES
    } catch {
      return DEFAULT_GHOST_CUSTOM_STORES
    }
  })

  const [selectedStoreId, setSelectedStoreId] = useState<string>(() => {
    if (appName) {
      try {
        const assignments = JSON.parse(
          localStorage.getItem('heroic_game_assignments') || '{}'
        )
        if (assignments[appName]) return assignments[appName]
      } catch {}
    }
    return localStorage.getItem('heroic_default_sideload_store') || 'none'
  })

  const [autoAssignDefaultStore, setAutoAssignDefaultStore] = useState<boolean>(
    () => {
      return localStorage.getItem('heroic_default_sideload_store') !== null
    }
  )

  const {
    refreshLibrary,
    platform,
    showDialogModal,
    sideloadedLibrary,
    epic,
    gog,
    amazon,
    zoom
  } = useContext(ContextProvider)
  const navigate = useNavigate()
  const goToAdvancedSettings = () => {
    backdropClick()
    navigate('/settings/advanced')
  }

  // Active tab state: 'manual' or 'scanner'
  const [activeTab, setActiveTab] = useState<'manual' | 'scanner'>('manual')

  // Auto-scanner states
  const [scannedCandidates, setScannedCandidates] = useState<GameCandidate[]>(
    []
  )
  const [scanningCandidates, setScanningCandidates] = useState(false)
  const [scanPhase, setScanPhase] = useState<
    'initial' | 'registry_done' | 'full_done'
  >('initial')
  const [activeScan, setActiveScan] = useState<'quick' | 'full' | null>(null)
  const [isAbortingScan, setIsAbortingScan] = useState(false)
  const [searchTitlesInput, setSearchTitlesInput] = useState('')
  const [searchOnlyByName, setSearchOnlyByName] = useState(true)
  const [importSelection, setImportSelection] = useState<
    Record<string, 'import' | 'blacklist' | 'none'>
  >({})
  const [blacklistCount, setBlacklistCount] = useState(0)
  const [scannedImports, setScannedImports] = useState<GameCandidate[]>([])
  const [scannedBlacklist, setScannedBlacklist] = useState<GameCandidate[]>([])
  const [hideDuplicates, setHideDuplicates] = useState(true)
  const [showBlacklistModal, setShowBlacklistModal] = useState(false)
  const [blacklistItems, setBlacklistItems] = useState<
    Array<{ title: string; executable: string }>
  >([])
  const [blacklistSearchQuery, setBlacklistSearchQuery] = useState('')
  const [logicalDrives, setLogicalDrives] = useState<string[]>([])
  const [selectedDrives, setSelectedDrives] = useState<Record<string, boolean>>(
    {}
  )

  function handleTitle(value: string) {
    value = sanitizeEditableGameTitle(removeSpecialcharacters(value))
    setTitle(value)
  }

  const appPlatform = gameInfo.install?.platform || platformToInstall

  useEffect(() => {
    window.api.steamgriddb.hasApiKey().then(setHasSgdbKey)
    window.api.getBlacklist().then((list) => setBlacklistCount(list.length))
    window.api.getLogicalDrives().then((drives: string[]) => {
      if (Array.isArray(drives)) {
        setLogicalDrives(drives)
        const initialDrives: Record<string, boolean> = {}
        drives.forEach((drive) => {
          initialDrives[drive] = true
        })
        setSelectedDrives(initialDrives)
      }
    })

    if (appName) {
      void getGameInfo(appName, 'sideload').then((info) => {
        if (!info || info.runner !== 'sideload') {
          return
        }
        setGameInfo(info)
        const {
          art_cover,
          art_square,
          install: { executable, platform },
          title,
          browserUrl,
          customUserAgent,
          launchFullScreen
        } = info

        if (executable && platform) {
          setSelectedExe(executable)
        }

        if (browserUrl) {
          setGameUrl(browserUrl)
        }

        if (customUserAgent) {
          setCustomUserAgent(customUserAgent)
        }

        if (launchFullScreen !== undefined) {
          setLaunchFullScreen(launchFullScreen)
        }

        setTitle(title)
        setImageUrl(art_square || '')
        setHeroUrl(art_cover && art_cover !== art_square ? art_cover : '')
      })

      void getGameSettings(appName, 'sideload').then((settings) => {
        if (settings?.launcherArgs) {
          setLauncherArgs(settings.launcherArgs)
        }
      })

      try {
        const rawAssignments =
          localStorage.getItem('heroic_game_assignments') || '{}'
        const assignments = JSON.parse(rawAssignments)
        if (assignments[appName]) {
          setSelectedStoreId(assignments[appName])
        }
      } catch {}
    } else {
      setApp_name(short.generate().toString())
    }
  }, [])

  // Suggest default Wine prefix if we're adding a new app
  useEffect(() => {
    if (editMode) return
    window.api.requestAppSettings().then(({ defaultWinePrefixDir }) => {
      const suggestedWinePrefix = `${defaultWinePrefixDir}/${title}`
      setWinePrefix?.(suggestedWinePrefix)
    })
  }, [title, editMode])

  useEffect(() => {
    if (launcherArgs.match(/%command/)) {
      setLauncherArgsError(
        t(
          'translation:options.gameargs.error.command',
          'The %command% syntax from Steam is not valid as game arguments.'
        )
      )
    } else if (launcherArgs.match(/[A-Z_]+=\S/)) {
      setLauncherArgsError(
        t(
          'translation:options.gameargs.error.env',
          'Environment variables must be configured in the table below.'
        )
      )
    } else {
      setLauncherArgsError('')
    }
  }, [launcherArgs, t])

  async function searchImage() {
    if (
      !title ||
      title.trim() === '' ||
      title.trim() === t('sideload.field.title', 'Title')
    )
      return

    setSearching(true)

    try {
      if (hasSgdbKey) {
        const searchResult = await window.api.steamgriddb.searchGame(title)
        if (Array.isArray(searchResult) && searchResult.length > 0) {
          const gameId = searchResult[0].id

          const settings = await window.api.requestAppSettings()
          const downloadCovers = settings?.steamGridDbDownloadCovers ?? true

          // Get grids (square art)
          const gridsResult = await window.api.steamgriddb.getGrids({
            gameId,
            styles: ['material']
          })
          if (Array.isArray(gridsResult) && gridsResult.length > 0) {
            const firstGrid = gridsResult[0].url
            if (firstGrid) {
              if (downloadCovers) {
                try {
                  const localGridPath =
                    await window.api.steamgriddb.downloadCover({
                      url: firstGrid,
                      appName: app_name,
                      targetType: 'square'
                    })
                  setImageUrl(localGridPath)
                } catch {
                  setImageUrl(firstGrid)
                }
              } else {
                setImageUrl(firstGrid)
              }
            }
          }

          // Get heroes (vertical cover art)
          const heroesResult = await window.api.steamgriddb.getHeroes({
            gameId
          })
          if (Array.isArray(heroesResult) && heroesResult.length > 0) {
            const firstHero = heroesResult[0].url
            if (firstHero) {
              if (downloadCovers) {
                try {
                  const localHeroPath =
                    await window.api.steamgriddb.downloadCover({
                      url: firstHero,
                      appName: app_name,
                      targetType: 'cover'
                    })
                  setHeroUrl(localHeroPath)
                } catch {
                  setHeroUrl(firstHero)
                }
              } else {
                setHeroUrl(firstHero)
              }
            }
          }
        }
      } else {
        const response = await axios.get(
          `https://steamgrid.usebottles.com/api/search/${title}`,
          { timeout: 3500 }
        )

        if (response.status === 200) {
          const steamGridImage = response.data as string

          if (steamGridImage && steamGridImage.startsWith('http')) {
            setImageUrl(steamGridImage)
          }
        } else {
          throw new Error('Fetch failed')
        }
      }
    } catch (error) {
      window.api.logError(`${error}`)
    } finally {
      setSearching(false)
    }
  }

  async function handleSelectLocalImage(target: 'cover' | 'square') {
    const path = await window.api.openDialog({
      buttonLabel: t('box.select.button', 'Select'),
      properties: ['openFile'],
      title: t('box.select.image', 'Select Image'),
      filters: [
        {
          name: 'Images',
          extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif']
        },
        { name: 'All', extensions: ['*'] }
      ]
    })

    if (!path) return
    if (target === 'cover') setHeroUrl(`file://${path}`)
    else setImageUrl(`file://${path}`)
  }

  async function handleInstall(): Promise<void> {
    setAddingApp(true)
    const hasExecutable = Boolean(selectedExe && selectedExe.trim().length > 0)

    // Tenta restaurar capas e metadados arquivados se o usuário readicionou o jogo
    const restored = tryRestoreArchivedDataForGame({ app_name, title })
    const finalCover =
      heroUrl && heroUrl !== fallbackImage
        ? heroUrl
        : restored.art_cover || imageUrl || fallbackImage
    const finalSquare =
      imageUrl && imageUrl !== fallbackImage
        ? imageUrl
        : restored.art_square || heroUrl || fallbackImage
    const finalTitle =
      title || restored.title || t('sideload.field.title', 'Title')

    const savedAppName =
      (await window.api.addNewApp({
        runner: 'sideload',
        app_name,
        title: finalTitle,
        install: {
          executable: selectedExe,
          platform: gameInfo.install?.platform ?? platformToInstall
        },
        art_cover: finalCover,
        is_installed: Boolean(
          hasExecutable ||
          gameUrl ||
          (!gameInfo.accountProvider && gameInfo.is_installed)
        ),
        art_square: finalSquare,
        canRunOffline: true,
        browserUrl: gameUrl,
        customUserAgent,
        launchFullScreen,
        allowDuplicateExecutable: !editMode
      })) || app_name
    const gameSettings = await getGameSettings(savedAppName, 'sideload')
    if (gameSettings) {
      const updatedConfig: any = {
        ...gameSettings,
        launcherArgs
      }
      if (!editMode) {
        updatedConfig.winePrefix = winePrefix
        updatedConfig.wineVersion = wineVersion
        updatedConfig.wineCrossoverBottle = crossoverBottle
      }
      window.api.writeConfig({
        appName: savedAppName,
        config: updatedConfig
      })
    }

    try {
      const rawAssignments =
        localStorage.getItem('heroic_game_assignments') || '{}'
      const assignments = JSON.parse(rawAssignments)
      if (selectedStoreId && selectedStoreId !== 'none') {
        assignments[savedAppName] = selectedStoreId
      } else {
        delete assignments[savedAppName]
      }
      localStorage.setItem(
        'heroic_game_assignments',
        JSON.stringify(assignments)
      )
      window.dispatchEvent(new Event('gameAssignmentsChanged'))
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'heroic_game_assignments' })
      )
    } catch (e) {
      console.error(
        'Erro ao salvar atribuição de loja para o jogo sideload:',
        e
      )
    }

    try {
      if (
        autoAssignDefaultStore &&
        selectedStoreId &&
        selectedStoreId !== 'none'
      ) {
        localStorage.setItem('heroic_default_sideload_store', selectedStoreId)
      } else if (!autoAssignDefaultStore) {
        localStorage.removeItem('heroic_default_sideload_store')
      }
    } catch (e) {
      console.error('Erro ao salvar loja padrão para sideload:', e)
    }

    await refreshLibrary({
      library: 'sideload',
      runInBackground: true,
      checkForUpdates: false
    })
    setAddingApp(false)
    return backdropClick()
  }

  const fileFilters = useCallback((platform: InstallPlatform) => {
    switch (platform) {
      case 'Windows':
      case 'windows':
      case 'Win32':
        return [
          { name: 'Executables', extensions: ['exe', 'msi'] },
          { name: 'Scripts', extensions: ['bat'] },
          { name: 'All', extensions: ['*'] }
        ]
      case 'linux':
        return [
          { name: 'AppImages', extensions: ['AppImage'] },
          { name: 'Other Binaries', extensions: ['sh', 'py', 'bin'] },
          { name: 'All', extensions: ['*'] }
        ]
      case 'osx':
      case 'Mac':
        return [
          { name: 'Apps', extensions: ['App'] },
          { name: 'Other Binaries', extensions: ['sh', 'py', 'bin'] },
          { name: 'All', extensions: ['*'] }
        ]
      case 'Android':
      case 'iOS':
      case 'Browser':
        return []
    }
  }, [])

  const handleRunExe = async () => {
    let exeToRun = ''
    const path = await window.api.openDialog({
      buttonLabel: t('box.select.button', 'Select'),
      properties: ['openFile'],
      title: t('box.runexe.title', 'Select EXE to Run'),
      filters: fileFilters(appPlatform)
    })
    if (path) {
      exeToRun = path
      try {
        setRunningSetup(true)
        const gameSettings = await getGameSettings(app_name, 'sideload')
        if (!gameSettings) {
          return
        }
        await writeConfig({
          appName: app_name,
          config: { ...gameSettings, winePrefix, wineVersion }
        })
        await window.api.runWineCommand({
          commandParts: [exeToRun],
          wait: true,
          protonVerb: 'runinprefix',
          gameSettings: {
            ...gameSettings,
            winePrefix,
            wineVersion: wineVersion || gameSettings.wineVersion
          }
        })
        setRunningSetup(false)
      } catch (error) {
        console.log('finished with error', error)
        setRunningSetup(false)
      }
    }
    return
  }

  function handleGameUrl(url: string) {
    if (!url.startsWith('https://')) {
      return setGameUrl(`https://${url}`)
    }

    setGameUrl(url)
  }

  function platformIcon() {
    const pIcon = availablePlatforms.filter(
      (p) => p.name === appPlatform.replace('Mac', 'macOS')
    )[0]?.icon

    if (!pIcon) return null

    return (
      <FontAwesomeIcon className="InstallModal__platformIcon" icon={pIcon} />
    )
  }

  const showSideloadExe = appPlatform !== 'Browser'

  const shouldShowRunExe =
    platform !== 'win32' &&
    appPlatform !== 'Mac' &&
    appPlatform !== 'linux' &&
    appPlatform !== 'Browser'

  // Helper to check if a scanned candidate is already in the sideloaded library store
  const isCandidateAlreadyAdded = useCallback(
    (candidate: GameCandidate) => {
      // Helper para normalizar caminhos
      const normalizePath = (p: string) => {
        if (!p) return ''
        return p.replace(/\\/g, '/').toLowerCase().trim()
      }

      // Helper para extrair o diretório pai
      const getDirName = (p: string) => {
        const parts = p.split('/')
        if (parts.length > 1) {
          parts.pop()
          return parts.join('/')
        }
        return p
      }

      // Helper para normalizar títulos de forma fuzzy alfanumérica
      const normalizeTitle = (t: string) => {
        if (!t) return ''
        return t
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '') // Remove acentos
          .replace(/[®™©]/g, '') // Remove símbolos especiais
          .replace(/[^a-z0-9]/gi, '') // Mantém apenas letras e números
          .toLowerCase()
          .trim()
      }

      const normExecutable = normalizePath(candidate.executable)
      const normTitle = normalizeTitle(candidate.title)
      const scannedDir = getDirName(normExecutable)

      const isMatch = (g: GameInfo) => {
        const gTitle = normalizeTitle(g.title || '')
        if (gTitle && gTitle === normTitle) {
          return true
        }

        const gExe = g.install?.executable
          ? normalizePath(g.install.executable)
          : ''
        if (gExe && scannedDir) {
          const gDir = getDirName(gExe)
          if (gDir === scannedDir) {
            return true
          }
        }
        return false
      }

      return sideloadedLibrary?.some(isMatch) || false
    },
    [sideloadedLibrary]
  )

  // Auto-scanner functions
  const handleScanCandidates = async () => {
    setScanningCandidates(true)
    setActiveScan('quick')
    try {
      const results = await window.api.discoverInstalledGames()
      results.sort((a, b) => a.title.localeCompare(b.title))
      setScannedCandidates(results)

      // Pre-calculate already added maps for fast lookup
      const addedExes = new Set<string>()
      const addedTitles = new Set<string>()
      const addKeys = (g: GameInfo) => {
        if (g.install?.executable)
          addedExes.add(g.install.executable.replace(/\\/g, '/').toLowerCase())
        if (g.title) addedTitles.add(g.title.trim().toLowerCase())
      }
      sideloadedLibrary?.forEach(addKeys)
      epic?.library?.forEach(addKeys)
      gog?.library?.forEach(addKeys)
      amazon?.library?.forEach(addKeys)
      zoom?.library?.forEach(addKeys)

      const initialSelection: Record<string, 'import' | 'blacklist' | 'none'> =
        {}
      const defaultImports: GameCandidate[] = []

      results.forEach((c) => {
        const normExe = c.executable.replace(/\\/g, '/').toLowerCase()
        const normTitle = c.title.trim().toLowerCase()
        const isDuplicate = addedExes.has(normExe) || addedTitles.has(normTitle)

        if (isDuplicate) {
          initialSelection[c.executable] = 'none'
        } else {
          initialSelection[c.executable] = 'import'
          defaultImports.push(c)
        }
      })

      setImportSelection(initialSelection)
      setScannedImports(defaultImports)
      setScannedBlacklist([])
      setScanPhase('registry_done')
    } catch (err) {
      window.api.logError(`Error discovering games: ${err}`)
    } finally {
      setScanningCandidates(false)
      setActiveScan(null)
      setIsAbortingScan(false)
    }
  }

  const handleScanAll = async () => {
    let activeSearchOnlyByName = searchOnlyByName
    if (searchOnlyByName && !searchTitlesInput.trim()) {
      setSearchOnlyByName(false)
      activeSearchOnlyByName = false
    }

    setScanningCandidates(true)
    setActiveScan('full')
    try {
      const searchTitles =
        activeSearchOnlyByName && searchTitlesInput
          ? searchTitlesInput
              .split(/[;,]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined

      const drivesToScan = Object.entries(selectedDrives)
        .filter(([_, enabled]) => enabled)
        .map(([drive, _]) => drive)

      const results = await window.api.discoverAllGames(
        searchTitles,
        drivesToScan
      )
      results.sort((a, b) => a.title.localeCompare(b.title))
      setScannedCandidates(results)

      // Pre-calculate already added maps for fast lookup
      const addedExes = new Set<string>()
      const addedTitles = new Set<string>()
      const addKeys = (g: GameInfo) => {
        if (g.install?.executable)
          addedExes.add(g.install.executable.replace(/\\/g, '/').toLowerCase())
        if (g.title) addedTitles.add(g.title.trim().toLowerCase())
      }
      sideloadedLibrary?.forEach(addKeys)
      epic?.library?.forEach(addKeys)
      gog?.library?.forEach(addKeys)
      amazon?.library?.forEach(addKeys)
      zoom?.library?.forEach(addKeys)

      const initialSelection: Record<string, 'import' | 'blacklist' | 'none'> =
        {}
      const defaultImports: GameCandidate[] = []

      results.forEach((c) => {
        const normExe = c.executable.replace(/\\/g, '/').toLowerCase()
        const normTitle = c.title.trim().toLowerCase()
        const isDuplicate = addedExes.has(normExe) || addedTitles.has(normTitle)

        if (isDuplicate) {
          initialSelection[c.executable] = 'none'
        } else {
          initialSelection[c.executable] = 'import'
          defaultImports.push(c)
        }
      })

      setImportSelection(initialSelection)
      setScannedImports(defaultImports)
      setScannedBlacklist([])
      setScanPhase('full_done')
    } catch (err) {
      window.api.logError(`Error scanning all games: ${err}`)
    } finally {
      setScanningCandidates(false)
      setActiveScan(null)
      setIsAbortingScan(false)
    }
  }

  const handleAbortScan = async () => {
    setIsAbortingScan(true)
    try {
      await window.api.abortScan()
    } catch (err) {
      window.api.logError(`Error aborting scan: ${err}`)
    }
  }

  const handleSelectAll = (action: 'import' | 'none') => {
    const newSelection: Record<string, 'import' | 'blacklist' | 'none'> = {}
    const toImport: GameCandidate[] = []

    scannedCandidates.forEach((c) => {
      if (action === 'import') {
        if (!isCandidateAlreadyAdded(c)) {
          newSelection[c.executable] = 'import'
          toImport.push(c)
        } else {
          newSelection[c.executable] = 'none'
        }
      } else {
        newSelection[c.executable] = 'none'
      }
    })

    setImportSelection(newSelection)
    setScannedImports(toImport)
    setScannedBlacklist([])
  }

  const handleToggleSelection = (
    executable: string,
    target: 'import' | 'blacklist'
  ) => {
    setImportSelection((prev) => {
      const current = prev[executable] || 'none'
      let next: 'import' | 'blacklist' | 'none' = 'none'

      if (target === 'import') {
        next = current === 'import' ? 'none' : 'import'
      } else {
        next = current === 'blacklist' ? 'none' : 'blacklist'
      }

      const newSelection = { ...prev, [executable]: next }

      const toImport: GameCandidate[] = []
      const toBlacklist: GameCandidate[] = []

      scannedCandidates.forEach((c) => {
        const sel = newSelection[c.executable] || 'none'
        if (sel === 'import') {
          toImport.push(c)
        } else if (sel === 'blacklist') {
          toBlacklist.push(c)
        }
      })

      setScannedImports(toImport)
      setScannedBlacklist(toBlacklist)

      return newSelection
    })
  }

  const displayedCandidates = React.useMemo(() => {
    if (!hideDuplicates) {
      return scannedCandidates
    }
    return scannedCandidates.filter((c) => !isCandidateAlreadyAdded(c))
  }, [scannedCandidates, hideDuplicates, isCandidateAlreadyAdded])

  const handleExportLog = async () => {
    const dateStr = new Date().toLocaleString()
    let logText = `Heroic Game Scanner Log - ${dateStr}\n`
    logText += `========================================\n\n`
    logText += `Jogos Escaneados: ${scannedCandidates.length}\n`
    logText += `Jogos Selecionados para Importar: ${scannedImports.length}\n`
    logText += `Jogos Selecionados para Blacklist: ${scannedBlacklist.length}\n\n`

    logText += `--- LISTA DE IMPORTAÇÃO ---\n`
    if (scannedImports.length === 0) {
      logText += `(Nenhum jogo selecionado para importação)\n`
    } else {
      scannedImports.forEach((g) => {
        logText += `- Título: ${g.title}\n  Executável: ${g.executable}\n`
      })
    }
    logText += `\n`

    logText += `--- LISTA NEGRA (BLACKLIST) ---\n`
    if (scannedBlacklist.length === 0) {
      logText += `(Nenhum jogo selecionado para blacklist)\n`
    } else {
      scannedBlacklist.forEach((g) => {
        logText += `- Título: ${g.title}\n  Executável: ${g.executable}\n`
      })
    }
    logText += `\n========================================\n`

    await window.api.exportScanLog(logText)
  }

  const handleClearBlacklist = async () => {
    await window.api.clearBlacklist()
    setBlacklistCount(0)
    setBlacklistItems([])
  }

  const handleViewBlacklist = async () => {
    const list = await window.api.getBlacklist()
    list.sort((a, b) => a.title.localeCompare(b.title))
    setBlacklistItems(list)
    setShowBlacklistModal(true)
  }

  const handleRemoveFromBlacklist = async (executable: string) => {
    await window.api.removeGameFromBlacklist(executable)
    const list = await window.api.getBlacklist()
    list.sort((a, b) => a.title.localeCompare(b.title))
    setBlacklistItems(list)
    setBlacklistCount(list.length)
  }

  const handleImportSelectedGames = async () => {
    setAddingApp(true)
    try {
      const gamesToImport = scannedCandidates.filter(
        (c) => importSelection[c.executable] === 'import'
      )
      const gamesToBlacklist = scannedCandidates.filter(
        (c) => importSelection[c.executable] === 'blacklist'
      )

      await window.api.importSelectedGames({
        gamesToImport,
        gamesToBlacklist
      })

      const list = await window.api.getBlacklist()
      setBlacklistCount(list.length)

      await refreshLibrary({
        library: 'sideload',
        runInBackground: true,
        checkForUpdates: false
      })
      backdropClick()
    } catch (err) {
      window.api.logError(`Error importing games: ${err}`)
    } finally {
      setAddingApp(false)
    }
  }

  const handleDeleteApp = () => {
    if (!appName) return
    showDialogModal({
      title: t('button.uninstall', 'Uninstall'),
      message: `Tem certeza de que deseja remover/desinstalar "${title}"?`,
      buttons: [
        {
          text: 'Cancelar',
          onClick: () => null
        },
        {
          text: 'Remover',
          onClick: async () => {
            setAddingApp(true)
            try {
              await window.api.bulkUninstall(
                [{ appName, runner: 'sideload' }],
                true,
                true
              )
              await refreshLibrary({
                library: 'sideload',
                runInBackground: true,
                checkForUpdates: false
              })
              window.dispatchEvent(
                new CustomEvent('heroicSelectGameInline', {
                  detail: { gameInfo: null }
                })
              )
              backdropClick()
            } catch (err) {
              window.api.logError(`Error deleting app ${appName}: ${err}`)
            } finally {
              setAddingApp(false)
            }
          }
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

  return (
    <DialogContent className="sideloadDialogContent">
      <div className="sideloadGrid">
        {/* Simulated HeroPanel (left panel) */}
        <div className="simulated-hero-panel">
          {/* Capa Vertical */}
          <div
            className={classNames('appImageContainer', {
              hasSgdbKey,
              searching,
              loading: imageLoading
            })}
            style={{
              position: 'relative',
              cursor: 'pointer',
              borderRadius: '16px 0px 0px 0px',
              border: 'none',
              width: 'calc(100% + 30px)',
              height: '420px',
              marginTop: '-15px',
              marginLeft: '-15px',
              marginRight: '-15px',
              overflow: 'hidden',
              boxShadow: '0 4px 15px rgba(0,0,0,0.5)',
              transition: 'all 0.2s ease',
              marginBottom: 0
            }}
            onClick={() =>
              hasSgdbKey
                ? setSgdbTarget('square')
                : handleSelectLocalImage('square')
            }
          >
            <CachedImage
              className={classNames('appImage', {
                blackWhiteImage: searching
              })}
              src={imageUrl ? imageUrl : fallbackImage}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              onLoad={() => setImageLoading(false)}
              onError={() => setImageLoading(false)}
            />
            {(searching || imageLoading) && (
              <div className="imageLoadingOverlay">
                <FontAwesomeIcon icon={faSpinner} spin size="3x" />
              </div>
            )}
            {hasSgdbKey && !searching && !imageLoading && (
              <div className="imageHoverOverlay">
                <FontAwesomeIcon icon={faSearch} size="3x" />
              </div>
            )}
          </div>

          {/* Title & Info */}
          <div
            style={{
              flex: 1,
              padding: '10px 0 0 0',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              alignItems: 'center'
            }}
          >
            <h3
              style={{
                margin: 0,
                fontSize: '18px',
                fontWeight: 'bold',
                color: '#fff',
                textAlign: 'center',
                wordBreak: 'break-word',
                maxWidth: '100%'
              }}
            >
              {title || 'Novo Jogo'}
            </h3>

            {/* Action Row */}
            <div
              style={{
                display: 'flex',
                gap: '12px',
                justifyContent: 'center',
                alignItems: 'center'
              }}
            >
              <div
                style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: '50%',
                  background: 'rgba(255, 255, 255, 0.08)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'rgba(255, 255, 255, 0.7)'
                }}
                title={appPlatform}
              >
                {platformIcon()}
              </div>
            </div>
          </div>
        </div>

        {/* Right simulated Settings Panel */}
        <div className="simulated-settings-panel">
          {/* Header */}
          {!sgdbTarget && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '12px'
              }}
            >
              <div
                style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
              >
                <h2
                  style={{
                    margin: 0,
                    fontSize: '18px',
                    fontWeight: 'bold',
                    color: '#fff'
                  }}
                >
                  {editMode
                    ? `${title} (Configurações)`
                    : t('sideload.add_title', 'Adicionar Jogo')}
                </h2>
                {editMode && (
                  <button
                    type="button"
                    onClick={handleDeleteApp}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: '#ff4444',
                      cursor: 'pointer',
                      padding: '4px 8px',
                      borderRadius: '4px',
                      transition: 'all 0.2s ease'
                    }}
                    title={t('button.delete', 'Excluir Jogo')}
                  >
                    <FontAwesomeIcon icon={faTrash} />
                  </button>
                )}
              </div>
              <button
                type="button"
                aria-label="close"
                className="dialog-close-button"
                onClick={backdropClick}
                style={{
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
                  cursor: 'pointer'
                }}
              >
                <FontAwesomeIcon icon={faTimes} style={{ fontSize: '18px' }} />
              </button>
            </div>
          )}

          {/* SteamGridDB Picker Mode */}
          {sgdbTarget ? (
            <div style={{ flex: 1, overflowY: 'auto' }}>
              <SteamGridDBPicker
                initialTitle={title}
                mode={sgdbTarget === 'cover' ? 'heroes' : 'grids'}
                hideCloseButton={false}
                onClose={() => {
                  if (initialSgdbTarget) {
                    backdropClick()
                  } else {
                    setSgdbTarget(null)
                  }
                }}
                onCancel={backdropClick}
                onFinish={handleInstall}
                isFinishDisabled={
                  (!selectedExe.length && !gameUrl) ||
                  addingApp ||
                  searching ||
                  Boolean(launcherArgsError)
                }
                onSelect={async (url: string) => {
                  const settings = await window.api.requestAppSettings()
                  const downloadCovers =
                    settings?.steamGridDbDownloadCovers ?? true

                  if (url.startsWith('http') && downloadCovers) {
                    setImageLoading(true)
                    try {
                      const localPath =
                        await window.api.steamgriddb.downloadCover({
                          url,
                          appName: app_name,
                          targetType:
                            sgdbTarget === 'cover' ? 'cover' : 'square'
                        })
                      if (sgdbTarget === 'cover') {
                        setHeroUrl(localPath)
                      } else {
                        setImageUrl(localPath)
                      }
                    } catch (err) {
                      console.error(
                        'Failed to download SteamGridDB cover:',
                        err
                      )
                      if (sgdbTarget === 'cover') {
                        setHeroUrl(url)
                      } else if (url !== imageUrl) {
                        setImageUrl(url)
                      }
                    } finally {
                      setImageLoading(false)
                    }
                  } else {
                    if (sgdbTarget === 'cover') {
                      setHeroUrl(url)
                    } else if (url !== imageUrl) {
                      setImageLoading(true)
                      setImageUrl(url)
                    }
                  }
                  setSgdbTarget(null)
                }}
              />
            </div>
          ) : (
            <>
              {/* Tabs */}
              <div
                style={{
                  display: 'flex',
                  borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                  marginBottom: '4px'
                }}
              >
                <button
                  type="button"
                  onClick={() => setActiveTab('manual')}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    borderBottom:
                      activeTab === 'manual'
                        ? '2px solid #00e5ff'
                        : '2px solid transparent',
                    color:
                      activeTab === 'manual'
                        ? '#00e5ff'
                        : 'rgba(255, 255, 255, 0.4)',
                    padding: '8px 16px',
                    fontSize: '13px',
                    fontWeight: '700',
                    cursor: 'pointer',
                    textTransform: 'uppercase',
                    transition: 'all 0.2s ease',
                    outline: 'none'
                  }}
                >
                  {editMode
                    ? t('button.settings', 'Configurações')
                    : t('button.add_manual', 'Adicionar Manual')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('scanner')
                  }}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    borderBottom:
                      activeTab === 'scanner'
                        ? '2px solid #00e5ff'
                        : '2px solid transparent',
                    color:
                      activeTab === 'scanner'
                        ? '#00e5ff'
                        : 'rgba(255, 255, 255, 0.4)',
                    padding: '8px 16px',
                    fontSize: '13px',
                    fontWeight: '700',
                    cursor: 'pointer',
                    textTransform: 'uppercase',
                    transition: 'all 0.2s ease',
                    outline: 'none'
                  }}
                >
                  {t('button.auto_scanner', 'Auto-Scanner')}
                </button>
              </div>

              {/* Scrollable Content Form */}
              <div
                className={classNames('sideloadForm', {
                  scannerTab: activeTab === 'scanner'
                })}
              >
                {activeTab === 'manual' ? (
                  <>
                    {/* Secao 1: Titulo e Imagens */}
                    <div>
                      <div style={sectionHeaderStyle}>
                        1. {t('sideload.section.info', 'Informações Gerais')}
                      </div>
                      <TextInputField
                        label={t('sideload.info.title', 'Game/App Title')}
                        placeholder={t(
                          'sideload.placeholder.title',
                          'Add a title to your Game/App'
                        )}
                        onChange={(newValue) => handleTitle(newValue)}
                        onBlur={async () => searchImage()}
                        htmlId="sideload-title"
                        value={title}
                        maxLength={MAX_GAME_TITLE_LENGTH}
                      />

                      {!hasSgdbKey && (
                        <div style={{ marginTop: '12px' }}>
                          <WarningMessage>
                            {t(
                              'edit-game.sgdb.no-key-prefix',
                              'To search SteamGridDB for cover art, add an API key in'
                            )}{' '}
                            <a
                              role="button"
                              tabIndex={0}
                              onClick={goToAdvancedSettings}
                              className="sgdbWarningLink"
                            >
                              {t(
                                'edit-game.sgdb.no-key-link',
                                'Settings → Advanced'
                              )}
                            </a>
                            .
                          </WarningMessage>
                        </div>
                      )}
                    </div>

                    {/* Secao 2: Executavel / URL do jogo */}
                    <div>
                      <div style={sectionHeaderStyle}>
                        2. {t('sideload.section.path', 'Caminho do Jogo')}
                      </div>

                      {showSideloadExe && (
                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '12px'
                          }}
                        >
                          <div
                            style={{ display: 'flex', flexDirection: 'column' }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '12px',
                                marginBottom: '-10px'
                              }}
                            >
                              <label
                                htmlFor="sideload-exe"
                                style={{
                                  margin: 0,
                                  fontSize: 'var(--text-sm)',
                                  fontWeight: 'normal',
                                  color: 'var(--text-secondary)'
                                }}
                              >
                                {t('sideload.info.exe', 'Select Executable')}
                              </label>
                              <InfoBox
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
                                    Instead,{' '}
                                    <NavLink to={'/login'}>
                                      log into
                                    </NavLink>{' '}
                                    the store, look for the game in your
                                    library, open the installation dialog, and
                                    click the &quot;Import Game&quot; button
                                  </Trans>
                                </div>
                              </InfoBox>
                            </div>
                            <PathSelectionBox
                              type="file"
                              onPathChange={(val) => {
                                let cleanVal = val.trim()
                                if (
                                  cleanVal.startsWith('"') &&
                                  cleanVal.endsWith('"')
                                ) {
                                  cleanVal = cleanVal.slice(1, -1)
                                }
                                setSelectedExe(cleanVal)
                                if (!editMode && cleanVal) {
                                  const rawName =
                                    cleanVal
                                      .split(/[/\\]/)
                                      .filter(Boolean)
                                      .pop()
                                      ?.replace(/\.[^/.]+$/, '') || ''
                                  const candidateTitle = rawName
                                    ? rawName.replace(/[-_.]+/g, ' ').trim()
                                    : ''
                                  const checkTitle =
                                    !title ||
                                    title === t('sideload.field.title', 'Title')
                                      ? candidateTitle
                                      : title
                                  const archived = getArchivedGameData({
                                    appName: app_name,
                                    title: checkTitle
                                  })
                                  if (archived) {
                                    if (archived.title) setTitle(archived.title)
                                    if (archived.art_cover)
                                      setHeroUrl(archived.art_cover)
                                    if (archived.art_square)
                                      setImageUrl(archived.art_square)
                                  } else if (
                                    (!title ||
                                      title ===
                                        t('sideload.field.title', 'Title')) &&
                                    candidateTitle
                                  ) {
                                    setTitle(candidateTitle)
                                  }
                                }
                              }}
                              path={selectedExe}
                              placeholder={t(
                                'sideload.info.exe',
                                'Select Executable'
                              )}
                              pathDialogTitle={t(
                                'box.sideload.exe',
                                'Select Executable'
                              )}
                              pathDialogDefaultPath={winePrefix}
                              pathDialogFilters={fileFilters(platformToInstall)}
                              htmlId="sideload-exe"
                              noDeleteButton
                            />
                            {platform === 'win32' && (
                              <div
                                style={{
                                  marginTop: '8px',
                                  display: 'flex',
                                  alignItems: 'center'
                                }}
                              >
                                <InfoBox
                                  text={t(
                                    'sideload.xbox-hint-title',
                                    'Importante! Se for adicionar um jogo Xbox app/Game Pass clique aqui para obter informações'
                                  )}
                                  align="left"
                                >
                                  <div
                                    style={{
                                      maxWidth: '450px',
                                      padding: '8px',
                                      lineHeight: '1.4',
                                      fontSize: '13px',
                                      color: 'var(--text-default)'
                                    }}
                                  >
                                    {t(
                                      'sideload.xbox-hint',
                                      'Dica para jogos do Xbox App/Game Pass: Devido a restrições de permissão do Windows na pasta XboxGames, a busca pelo navegador de arquivos pode falhar. Se isso ocorrer, copie o caminho completo do executável no explorer e cole diretamente no campo acima (aspas serão removidas automaticamente).'
                                    )}
                                  </div>
                                </InfoBox>
                              </div>
                            )}
                          </div>

                          <div
                            style={{ display: 'flex', flexDirection: 'column' }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '12px',
                                marginBottom: '-10px'
                              }}
                            >
                              <label
                                htmlFor="sideload-args"
                                style={{
                                  margin: 0,
                                  fontSize: 'var(--text-sm)',
                                  fontWeight: 'normal',
                                  color: 'var(--text-secondary)'
                                }}
                              >
                                {t('translation:options.gameargs.title')}
                              </label>
                              <InfoBox
                                text={t('translation:infobox.help', 'Help')}
                                align="right"
                              >
                                <span>
                                  {t('translation:help.other.part4')}
                                  <strong>
                                    {t('translation:help.other.part5')}
                                  </strong>
                                  {t('translation:help.other.part6')}
                                  <strong>{` -nolauncher `}</strong>
                                  {t('translation:help.other.part7')}
                                </span>
                              </InfoBox>
                            </div>
                            <TextInputField
                              htmlId="sideload-args"
                              placeholder={t(
                                'translation:options.gameargs.placeholder'
                              )}
                              value={launcherArgs}
                              onChange={(newValue: string) =>
                                setLauncherArgs(newValue)
                              }
                              afterInput={
                                launcherArgsError ? (
                                  <p className="error">{launcherArgsError}</p>
                                ) : undefined
                              }
                            />
                          </div>
                        </div>
                      )}

                      {!showSideloadExe && (
                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '12px'
                          }}
                        >
                          <TextInputField
                            label={t('sideload.info.broser', 'BrowserURL')}
                            placeholder={t(
                              'sideload.placeholder.url',
                              'Paste the Game URL here'
                            )}
                            onChange={(newValue: string) =>
                              handleGameUrl(newValue)
                            }
                            htmlId="sideload-game-url"
                            value={gameUrl}
                          />
                          <TextInputField
                            label={t(
                              'sideload.info.useragent',
                              'Custom User Agent'
                            )}
                            placeholder={t(
                              'sideload.placeholder.useragent',
                              'Write a custom user agent here to be used on this browser app/game'
                            )}
                            onChange={(newValue: string) =>
                              setCustomUserAgent(newValue)
                            }
                            htmlId="sideload-user-agent"
                            value={customUserAgent}
                          />
                          <ToggleSwitch
                            htmlId="launch-fullscreen"
                            value={launchFullScreen}
                            handleChange={() =>
                              setLaunchFullScreen(!launchFullScreen)
                            }
                            title={t(
                              'sideload.info.fullscreen',
                              'Launch Fullscreen (F11 to exit)'
                            )}
                          />
                        </div>
                      )}
                    </div>

                    {/* Secao 3: Loja de Origem */}
                    <div>
                      <div style={sectionHeaderStyle}>
                        3. {t('sideload.section.store', 'Loja de Origem')}
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px'
                        }}
                      >
                        <SelectField
                          label={t(
                            'sideload.field.store',
                            'Vincular a esta Loja:'
                          )}
                          htmlId="sideload-store"
                          value={selectedStoreId}
                          onChange={(e) => setSelectedStoreId(e.target.value)}
                        >
                          <MenuItem value="none">
                            <em>
                              {t(
                                'sideload.store.none',
                                'Nenhuma Loja (Sem vínculo)'
                              )}
                            </em>
                          </MenuItem>
                          {customStores.map((store) => (
                            <MenuItem key={store.id} value={store.id}>
                              <Box
                                sx={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 1
                                }}
                              >
                                <span>{store.name}</span>
                              </Box>
                            </MenuItem>
                          ))}
                        </SelectField>

                        <label
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            cursor: 'pointer',
                            fontSize: '13px',
                            color: 'rgba(255, 255, 255, 0.7)',
                            marginTop: '4px'
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={autoAssignDefaultStore}
                            onChange={(e) =>
                              setAutoAssignDefaultStore(e.target.checked)
                            }
                            style={{
                              accentColor: '#00e5ff',
                              width: '16px',
                              height: '16px',
                              cursor: 'pointer'
                            }}
                          />
                          <span>
                            {t(
                              'sideload.store.remember_default',
                              'Vincular automaticamente todos os próximos jogos adicionados a esta loja'
                            )}
                          </span>
                        </label>
                      </div>
                    </div>

                    {/* Secao 4: Plataforma & Wine (children) */}
                    {!editMode && children && (
                      <div>
                        <div style={sectionHeaderStyle}>
                          4.{' '}
                          {t('sideload.section.wine', 'Runner e Configurações')}
                        </div>
                        {children}
                      </div>
                    )}
                  </>
                ) : (
                  /* AUTO-SCANNER TAB CONTENT */
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '16px',
                      flex: 1,
                      minHeight: 0
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}
                    >
                      <div
                        style={{
                          fontSize: '13px',
                          color: 'rgba(255, 255, 255, 0.6)'
                        }}
                      >
                        {scannedCandidates.length > 0
                          ? hideDuplicates
                            ? `Mostrando ${displayedCandidates.length} de ${scannedCandidates.length} candidatos (ocultando ${scannedCandidates.length - displayedCandidates.length} já adicionados)`
                            : `Encontrado(s) ${scannedCandidates.length} jogo(s) candidatos.`
                          : 'Use o scanner para procurar jogos instalados no seu PC.'}
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          type="button"
                          onClick={handleViewBlacklist}
                          className="button is-warning is-outlined"
                          style={{
                            padding: '4px 12px',
                            fontSize: '12px',
                            height: '32px'
                          }}
                          disabled={scanningCandidates}
                        >
                          Ver Blacklist ({blacklistCount})
                        </button>
                        {scanningCandidates ? (
                          <button
                            type="button"
                            onClick={handleAbortScan}
                            className="button is-danger"
                            style={{
                              padding: '4px 12px',
                              fontSize: '12px',
                              height: '32px'
                            }}
                            disabled={isAbortingScan}
                          >
                            {isAbortingScan ? (
                              <>
                                <FontAwesomeIcon
                                  icon={faSpinner}
                                  spin
                                  style={{ marginRight: '6px' }}
                                />
                                Cancelando...
                              </>
                            ) : (
                              <>
                                <FontAwesomeIcon
                                  icon={faTimes}
                                  style={{ marginRight: '6px' }}
                                />
                                Cancelar Varredura
                              </>
                            )}
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={handleScanCandidates}
                              className="button is-secondary"
                              style={{
                                padding: '4px 12px',
                                fontSize: '12px',
                                height: '32px'
                              }}
                            >
                              <FontAwesomeIcon
                                icon={faSyncAlt}
                                style={{ marginRight: '6px' }}
                              />
                              Varredura Rápida
                            </button>
                            <button
                              type="button"
                              onClick={handleScanAll}
                              className="button is-secondary"
                              style={{
                                padding: '4px 12px',
                                fontSize: '12px',
                                height: '32px'
                              }}
                            >
                              <FontAwesomeIcon
                                icon={faSyncAlt}
                                style={{ marginRight: '6px' }}
                              />
                              Varredura Completa
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* SELEÇÃO DE HDS */}
                    {logicalDrives.length > 0 && scanPhase !== 'full_done' && (
                      <div
                        style={{
                          background: 'rgba(255, 255, 255, 0.03)',
                          borderRadius: '8px',
                          padding: '12px',
                          border: '1px solid rgba(255, 255, 255, 0.08)',
                          marginTop: '-4px',
                          marginBottom: '4px'
                        }}
                      >
                        <span
                          style={{
                            display: 'block',
                            fontSize: '12px',
                            fontWeight: '700',
                            color: 'rgba(255, 255, 255, 0.6)',
                            marginBottom: '8px',
                            textTransform: 'uppercase',
                            letterSpacing: '0.5px'
                          }}
                        >
                          Selecione os HDs para o Escaneamento Completo:
                        </span>
                        <div
                          style={{
                            display: 'flex',
                            gap: '16px',
                            flexWrap: 'wrap'
                          }}
                        >
                          {logicalDrives.map((drive) => (
                            <label
                              key={drive}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                fontSize: '13px',
                                color: '#fff',
                                cursor: 'pointer',
                                userSelect: 'none'
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={!!selectedDrives[drive]}
                                onChange={(e) => {
                                  setSelectedDrives({
                                    ...selectedDrives,
                                    [drive]: e.target.checked
                                  })
                                }}
                                style={{
                                  width: '16px',
                                  height: '16px',
                                  accentColor: '#00ffff',
                                  cursor: 'pointer'
                                }}
                              />
                              💾 {drive}
                            </label>
                          ))}
                        </div>
                      </div>
                    )}

                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        marginBottom: '4px'
                      }}
                    >
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          fontSize: '13px',
                          color: 'rgba(255, 255, 255, 0.75)',
                          cursor: 'pointer',
                          userSelect: 'none'
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={searchOnlyByName}
                          onChange={(e) =>
                            setSearchOnlyByName(e.target.checked)
                          }
                          style={{
                            width: '16px',
                            height: '16px',
                            accentColor: '#00ffff',
                            cursor: 'pointer'
                          }}
                        />
                        Desabilitar escaneamento completo (buscar apenas pelos
                        nomes digitados)
                      </label>

                      {searchOnlyByName && (
                        <TextInputField
                          label="Buscar Jogos Específicos (separados por vírgula)"
                          placeholder="Digite o nome dos jogos, ex: GTA, Cyberpunk, Witcher"
                          onChange={(newValue) =>
                            setSearchTitlesInput(newValue)
                          }
                          htmlId="scanner-search-titles"
                          value={searchTitlesInput}
                        />
                      )}
                    </div>

                    {scannedCandidates.length > 0 && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '4px 0',
                          marginTop: '-8px',
                          marginBottom: '-4px'
                        }}
                      >
                        <label
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            fontSize: '13px',
                            color: 'rgba(255, 255, 255, 0.75)',
                            cursor: 'pointer',
                            userSelect: 'none'
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={hideDuplicates}
                            onChange={(e) =>
                              setHideDuplicates(e.target.checked)
                            }
                            style={{
                              width: '16px',
                              height: '16px',
                              accentColor: '#00ffff',
                              cursor: 'pointer'
                            }}
                          />
                          Ocultar itens escaneados que já estão adicionados no
                          Heroic
                        </label>

                        <div style={{ display: 'flex', gap: '12px' }}>
                          <button
                            type="button"
                            onClick={() => handleSelectAll('import')}
                            style={{
                              background: 'transparent',
                              border: 'none',
                              color: '#00ffff',
                              fontSize: '12.5px',
                              fontWeight: '600',
                              cursor: 'pointer',
                              padding: 0,
                              outline: 'none'
                            }}
                          >
                            Marcar Todos
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSelectAll('none')}
                            style={{
                              background: 'transparent',
                              border: 'none',
                              color: '#ff4444',
                              fontSize: '12.5px',
                              fontWeight: '600',
                              cursor: 'pointer',
                              padding: 0,
                              outline: 'none'
                            }}
                          >
                            Desmarcar Todos
                          </button>
                        </div>
                      </div>
                    )}

                    {scanningCandidates && (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          padding: '40px 0',
                          gap: '12px',
                          flex: 1
                        }}
                      >
                        <FontAwesomeIcon
                          icon={faSpinner}
                          spin
                          size="2x"
                          style={{ color: '#00e5ff' }}
                        />
                        <span
                          style={{
                            fontSize: '14px',
                            color: 'rgba(255, 255, 255, 0.7)'
                          }}
                        >
                          {activeScan === 'quick'
                            ? 'Escaneando o registro do Windows por executáveis de jogos...'
                            : 'Procurando por jogos (Isso pode levar alguns minutos dependendo do seu PC)...'}
                        </span>
                      </div>
                    )}

                    {!scanningCandidates && scannedCandidates.length === 0 && (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          padding: '40px 0',
                          gap: '10px',
                          background: 'rgba(255, 255, 255, 0.02)',
                          borderRadius: '8px',
                          border: '1px dashed rgba(255, 255, 255, 0.1)',
                          flex: 1
                        }}
                      >
                        <span
                          style={{
                            fontSize: '14px',
                            color: 'rgba(255, 255, 255, 0.5)'
                          }}
                        >
                          {scanPhase === 'initial'
                            ? 'Nenhum candidato encontrado. Clique em "Varredura Rápida" ou "Varredura Completa" acima.'
                            : 'Nenhum candidato encontrado. Tente outra varredura.'}
                        </span>
                      </div>
                    )}

                    {!scanningCandidates &&
                      scannedCandidates.length > 0 &&
                      displayedCandidates.length === 0 && (
                        <div
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '40px 0',
                            gap: '10px',
                            background: 'rgba(255, 255, 255, 0.02)',
                            borderRadius: '8px',
                            border: '1px dashed rgba(255, 255, 255, 0.1)',
                            flex: 1
                          }}
                        >
                          <span
                            style={{
                              fontSize: '14px',
                              color: 'rgba(255, 255, 255, 0.5)',
                              textAlign: 'center'
                            }}
                          >
                            Todos os candidatos escaneados já foram adicionados
                            ao Heroic.
                            <br />
                            Desmarque &quot;Ocultar itens escaneados...&quot;
                            acima para visualizá-los.
                          </span>
                        </div>
                      )}

                    {!scanningCandidates && displayedCandidates.length > 0 && (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '10px',
                          overflowY: 'auto',
                          flex: 1,
                          minHeight: 0,
                          paddingRight: '4px'
                        }}
                      >
                        {displayedCandidates.map((c) => {
                          const selection =
                            importSelection[c.executable] || 'none'
                          return (
                            <div
                              key={c.executable}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '12px',
                                padding: '10px 12px',
                                background: 'rgba(255, 255, 255, 0.02)',
                                borderRadius: '8px',
                                border: '1px solid rgba(255, 255, 255, 0.05)',
                                transition: 'all 0.2s ease'
                              }}
                            >
                              <CachedImage
                                src={c.art_square || fallbackImage}
                                alt={c.title}
                                style={{
                                  width: '40px',
                                  height: '54px',
                                  objectFit: 'cover',
                                  borderRadius: '4px',
                                  border: '1px solid rgba(255,255,255,0.08)'
                                }}
                              />
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div
                                  style={{
                                    fontSize: '14px',
                                    fontWeight: 'bold',
                                    color: '#fff',
                                    textOverflow: 'ellipsis',
                                    overflow: 'hidden',
                                    whiteSpace: 'nowrap'
                                  }}
                                >
                                  {c.title}
                                </div>
                                <div
                                  style={{
                                    fontSize: '11px',
                                    color: 'rgba(255,255,255,0.4)',
                                    textOverflow: 'ellipsis',
                                    overflow: 'hidden',
                                    whiteSpace: 'nowrap'
                                  }}
                                  title={c.executable}
                                >
                                  {c.executable}
                                </div>
                              </div>
                              <div
                                style={{
                                  display: 'flex',
                                  gap: '8px',
                                  flexShrink: 0,
                                  alignItems: 'center'
                                }}
                              >
                                {isCandidateAlreadyAdded(c) && (
                                  <span
                                    style={{
                                      fontSize: '11px',
                                      color: '#ffcc00',
                                      background: 'rgba(255, 204, 0, 0.1)',
                                      padding: '3px 8px',
                                      borderRadius: '6px',
                                      border:
                                        '1px solid rgba(255, 204, 0, 0.3)',
                                      fontWeight: 'bold',
                                      marginRight: '4px'
                                    }}
                                  >
                                    Já Adicionado
                                  </span>
                                )}
                                <label
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    fontSize: '12px',
                                    cursor: 'pointer',
                                    background:
                                      selection === 'import'
                                        ? 'rgba(0, 229, 255, 0.12)'
                                        : 'rgba(255,255,255,0.02)',
                                    border: `1px solid ${selection === 'import' ? '#00e5ff' : 'rgba(255,255,255,0.1)'}`,
                                    color:
                                      selection === 'import'
                                        ? '#00e5ff'
                                        : 'rgba(255, 255, 255, 0.6)',
                                    padding: '4px 10px',
                                    borderRadius: '6px',
                                    userSelect: 'none',
                                    transition: 'all 0.2s ease'
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={selection === 'import'}
                                    onChange={() =>
                                      handleToggleSelection(
                                        c.executable,
                                        'import'
                                      )
                                    }
                                    style={{ display: 'none' }}
                                  />
                                  <FontAwesomeIcon
                                    icon={faCheck}
                                    style={{
                                      width: '12px',
                                      opacity: selection === 'import' ? 1 : 0.3
                                    }}
                                  />
                                  Importar
                                </label>

                                <label
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    fontSize: '12px',
                                    cursor: 'pointer',
                                    background:
                                      selection === 'blacklist'
                                        ? 'rgba(255, 68, 68, 0.12)'
                                        : 'rgba(255,255,255,0.02)',
                                    border: `1px solid ${selection === 'blacklist' ? '#ff4444' : 'rgba(255,255,255,0.1)'}`,
                                    color:
                                      selection === 'blacklist'
                                        ? '#ff4444'
                                        : 'rgba(255, 255, 255, 0.6)',
                                    padding: '4px 10px',
                                    borderRadius: '6px',
                                    userSelect: 'none',
                                    transition: 'all 0.2s ease'
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={selection === 'blacklist'}
                                    onChange={() =>
                                      handleToggleSelection(
                                        c.executable,
                                        'blacklist'
                                      )
                                    }
                                    style={{ display: 'none' }}
                                  />
                                  <FontAwesomeIcon
                                    icon={faBan}
                                    style={{
                                      width: '12px',
                                      opacity:
                                        selection === 'blacklist' ? 1 : 0.3
                                    }}
                                  />
                                  Blacklist
                                </label>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Dialog Footer Actions */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  borderTop: '1px solid rgba(255, 255, 255, 0.08)',
                  paddingTop: '12px',
                  marginTop: 'auto'
                }}
              >
                <div>
                  {activeTab === 'scanner' && scannedCandidates.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportLog}
                      className="button is-secondary"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px'
                      }}
                    >
                      <FontAwesomeIcon icon={faFileAlt} />
                      Salvar Log
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '12px' }}>
                  {activeTab === 'manual' && shouldShowRunExe && (
                    <button
                      type="button"
                      onClick={async () => handleRunExe()}
                      className={`button is-secondary`}
                      disabled={runningSetup || !title.length}
                    >
                      {runningSetup
                        ? t('button.running-setup', 'Running Setup')
                        : t('button.run-exe-first', 'Run Installer First')}
                    </button>
                  )}

                  {activeTab === 'manual' ? (
                    <button
                      type="button"
                      onClick={async () => handleInstall()}
                      className={`button is-success`}
                      disabled={
                        (!selectedExe.length && !gameUrl) ||
                        addingApp ||
                        searching ||
                        Boolean(launcherArgsError)
                      }
                    >
                      {addingApp && <FontAwesomeIcon icon={faSpinner} spin />}
                      {!addingApp && t('button.finish', 'Finish')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleImportSelectedGames}
                      className={`button is-success`}
                      disabled={scannedCandidates.length === 0 || addingApp}
                    >
                      {addingApp && <FontAwesomeIcon icon={faSpinner} spin />}
                      {!addingApp && t('button.finish', 'Terminar')}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {showBlacklistModal && (
        <div
          className="blacklist-modal-overlay"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.7)',
            zIndex: 9999,
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            backdropFilter: 'blur(4px)'
          }}
        >
          <div
            className="blacklist-modal-content"
            style={{
              background: 'var(--body-background, #1a1b26)',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              borderRadius: '12px',
              width: '600px',
              maxHeight: '80vh',
              display: 'flex',
              flexDirection: 'column',
              padding: '24px',
              boxShadow: '0 8px 32px rgba(0, 0, 0, 0.5)'
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '16px'
              }}
            >
              <h3
                style={{
                  margin: 0,
                  fontSize: '18px',
                  fontWeight: '600',
                  color: '#fff'
                }}
              >
                Jogos na Blacklist ({blacklistItems.length})
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowBlacklistModal(false)
                  setBlacklistSearchQuery('')
                }}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'rgba(255, 255, 255, 0.5)',
                  cursor: 'pointer',
                  fontSize: '18px',
                  padding: '4px'
                }}
              >
                <FontAwesomeIcon icon={faTimes} />
              </button>
            </div>

            {/* Campo de Busca na Blacklist */}
            {blacklistItems.length > 0 && (
              <div
                style={{
                  position: 'relative',
                  marginBottom: '16px',
                  display: 'flex',
                  alignItems: 'center'
                }}
              >
                <FontAwesomeIcon
                  icon={faSearch}
                  style={{
                    position: 'absolute',
                    left: '12px',
                    color: 'rgba(255, 255, 255, 0.4)',
                    fontSize: '13px',
                    pointerEvents: 'none'
                  }}
                />
                <input
                  type="text"
                  value={blacklistSearchQuery}
                  onChange={(e) => setBlacklistSearchQuery(e.target.value)}
                  placeholder="Pesquisar jogo ou executável na blacklist..."
                  style={{
                    width: '100%',
                    padding: '8px 36px 8px 34px',
                    background: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: '8px',
                    color: '#fff',
                    fontSize: '13px',
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                />
                {blacklistSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setBlacklistSearchQuery('')}
                    style={{
                      position: 'absolute',
                      right: '10px',
                      background: 'transparent',
                      border: 'none',
                      color: 'rgba(255, 255, 255, 0.5)',
                      cursor: 'pointer',
                      fontSize: '13px',
                      padding: '2px'
                    }}
                  >
                    <FontAwesomeIcon icon={faTimes} />
                  </button>
                )}
              </div>
            )}

            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                paddingRight: '6px'
              }}
            >
              {(() => {
                const query = blacklistSearchQuery.toLowerCase().trim()
                const filteredItems = blacklistItems.filter(
                  (item) =>
                    !query ||
                    item.title.toLowerCase().includes(query) ||
                    item.executable.toLowerCase().includes(query)
                )

                if (blacklistItems.length === 0) {
                  return (
                    <div
                      style={{
                        textAlign: 'center',
                        color: 'rgba(255, 255, 255, 0.4)',
                        padding: '40px 0'
                      }}
                    >
                      A blacklist está vazia.
                    </div>
                  )
                }

                if (filteredItems.length === 0) {
                  return (
                    <div
                      style={{
                        textAlign: 'center',
                        color: 'rgba(255, 255, 255, 0.4)',
                        padding: '40px 0'
                      }}
                    >
                      Nenhum item bloqueado corresponde à busca &quot;
                      {blacklistSearchQuery}&quot;.
                    </div>
                  )
                }

                return filteredItems.map((item, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      background: 'rgba(255, 255, 255, 0.02)',
                      border: '1px solid rgba(255, 255, 255, 0.05)',
                      borderRadius: '8px',
                      padding: '12px 16px',
                      gap: '12px'
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: '500',
                          color: '#fff',
                          fontSize: '14px',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}
                      >
                        {item.title}
                      </div>
                      <div
                        style={{
                          fontSize: '11px',
                          color: 'rgba(255, 255, 255, 0.4)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          marginTop: '2px'
                        }}
                      >
                        {item.executable}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="button outline"
                      onClick={() => handleRemoveFromBlacklist(item.executable)}
                      style={{
                        padding: '6px',
                        borderRadius: '6px',
                        borderColor: 'rgba(255, 255, 255, 0.1)',
                        color: '#ff4444',
                        cursor: 'pointer',
                        minWidth: '32px',
                        height: '32px',
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'center',
                        background: 'transparent'
                      }}
                    >
                      <FontAwesomeIcon
                        icon={faTrash}
                        style={{ width: '12px' }}
                      />
                    </button>
                  </div>
                ))
              })()}
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginTop: '20px',
                borderTop: '1px solid rgba(255, 255, 255, 0.05)',
                paddingTop: '16px'
              }}
            >
              <div>
                {blacklistItems.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearBlacklist}
                    className="button is-danger is-outlined"
                    style={{ padding: '6px 16px', fontSize: '13px' }}
                  >
                    Limpar Blacklist
                  </button>
                )}
              </div>
              <button
                type="button"
                className="button is-secondary"
                onClick={() => setShowBlacklistModal(false)}
                style={{ padding: '6px 16px', fontSize: '13px' }}
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </DialogContent>
  )
}
