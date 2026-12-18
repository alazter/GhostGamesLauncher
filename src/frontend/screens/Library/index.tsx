import './index.css'

import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  memo
} from 'react'

import ArrowDropUp from '@mui/icons-material/ArrowDropUp'
import ArrowDropDown from '@mui/icons-material/ArrowDropDown'
import { Header, UpdateComponent } from 'frontend/components/UI'
import { useTranslation } from 'react-i18next'
import Fuse from 'fuse.js'

import ContextProvider from 'frontend/state/ContextProvider'
import {
  syncAutoStoreAssignments,
  assignGameToPiratasStore,
  syncPiratasStoreAssignments
} from 'frontend/helpers/autoStoreAssignments'
import {
  OPEN_GAME_INLINE_SETTINGS_EVENT,
  OpenGameInlineSettingsTarget,
  consumePendingInlineSettingsTarget,
  resolveLibraryGameForSettings
} from 'frontend/helpers/openGameInlineSettings'
import {
  syncNewGamesTracker,
  isGameRecentlyAdded,
  getNewGamesMap,
  sortGamesByPlaytime,
  getNewestGamesPrioritized,
  NewGamesMap
} from 'frontend/helpers/newGamesTracker'

import GamesList from './components/GamesList'
import {
  LIBRARY_GO_TO_END_EVENT,
  LIBRARY_GO_TO_START_EVENT,
  navigateVirtualLibrary
} from './components/GamesList/libraryNavigation'
import { FavouriteGame, GameInfo, HiddenGame, Runner } from 'common/types'
import type { StorageDrive } from 'common/types/ipc'
import { extractGameDriveLetter } from 'common/gameInstallDirectory'
import ErrorComponent from 'frontend/components/UI/ErrorComponent'
import LibraryHeader from './components/LibraryHeader'
import {
  amazonCategories,
  epicCategories,
  gogCategories,
  sideloadedCategories,
  zoomCategories,
  normalizeTitle,
  getDuplicateGameIds,
  normalizeTitleForDuplicateCheck
} from 'frontend/helpers/library'
import RecentlyPlayed from './components/RecentlyPlayed'
import LibraryContext from './LibraryContext'
import { isPlaytestOrDemo } from 'frontend/helpers/customStoreFiltering'
import {
  clearUpdatesOnlyFromAllStoreFilters,
  loadStoreFilterSettings,
  saveStoreFilterSettings
} from 'frontend/helpers/storeFiltersStorage'
import { Category, PlatformsFilters, StoresFilters } from 'frontend/types'
import { hasHelp } from 'frontend/hooks/hasHelp'
import EmptyLibraryMessage from './components/EmptyLibrary'
import CategoriesManager from './components/CategoriesManager'
import LibraryTour from './components/LibraryTour'
import HeroPanel from './components/HeroPanel'
import InlineGameSettings from './components/InlineGameSettings'
import { openInstallGameModal } from 'frontend/state/InstallGameModal'
import { configStore } from 'frontend/helpers/electronStores'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faCloud, faSpinner } from '@fortawesome/free-solid-svg-icons'
import { syncLocalStorageToBackend } from 'frontend/utils/localStorageBackup'
import {
  CloudBackupVisualState,
  computeCloudBackupVisualStatus
} from 'frontend/helpers/cloudBackupStatus'
const storage = window.localStorage

type SearchableGame = {
  original: GameInfo
  title: string
  normalizedTitle: string
}

export default memo(function Library(): JSX.Element {
  const { t } = useTranslation()

  const {
    libraryStatus,
    refreshing,
    refreshingInTheBackground,
    epic,
    gog,
    amazon,
    zoom,
    steam,
    sideloadedLibrary,
    favouriteGames,
    libraryTopSection,
    platform,
    currentCustomCategories,
    customCategories,
    hiddenGames,
    gameUpdates
  } = useContext(ContextProvider)

  hasHelp(
    'library',
    t('help.title.library', 'Library'),
    <p>{t('help.content.library', 'Shows all owned games.')}</p>
  )

  const [layout, setLayout] = useState(storage.getItem('layout') || 'grid')
  const handleLayout = (layout: string) => {
    storage.setItem('layout', layout)
    setLayout(layout)
  }

  const [cardZoom, setCardZoom] = useState<number>(() => {
    const steps = [160, 180, 210, 240, 280, 340, 360]
    const stored = parseInt(storage.getItem('heroic_card_zoom') || '210')
    if (steps.includes(stored)) return stored
    return steps.reduce(
      (prev, curr) =>
        Math.abs(curr - stored) < Math.abs(prev - stored) ? curr : prev,
      210
    )
  })

  const [backupState, setBackupState] =
    useState<CloudBackupVisualState>('inactive')
  const [daysSinceBackup, setDaysSinceBackup] = useState<number>(0)
  const [isUploading, setIsUploading] = useState(false)
  const [lastSuccessTime, setLastSuccessTime] = useState<number>(0)
  const [lastErrorMsg, setLastErrorMsg] = useState<string>('')
  const [cloudBackupProvider, setCloudBackupProvider] = useState<string>('none')
  const [cloudAccountName, setCloudAccountName] = useState<string>('')
  const [isHovered, setIsHovered] = useState(false)
  const [isTimedVisible, setIsTimedVisible] = useState(true)

  const cloudNick = useMemo(() => {
    if (!cloudAccountName) return ''
    const nick = cloudAccountName.includes('@')
      ? cloudAccountName.split('@')[0]
      : cloudAccountName
    // Supressão estrita de placeholders genéricos como "Conta Conectada", "Conta Google", etc.
    if (
      !nick ||
      nick.toLowerCase().includes('conta') ||
      nick.toLowerCase().includes('connected')
    ) {
      return ''
    }
    return nick
  }, [cloudAccountName])

  // Ciclo dinâmico do texto de status/data do backup:
  // 1. Visível por 7s ao carregar a tela
  // 2. Transição suave periódica (a cada 45s, surge por 6s e depois desaparece)
  // 3. Permanece visível sempre que o usuário passa o mouse (isHovered) ou durante upload (isUploading)
  useEffect(() => {
    setIsTimedVisible(true)
    let hideTimer = setTimeout(() => {
      setIsTimedVisible(false)
    }, 7000)

    const cycleInterval = setInterval(() => {
      setIsTimedVisible(true)
      clearTimeout(hideTimer)
      hideTimer = setTimeout(() => {
        setIsTimedVisible(false)
      }, 6000)
    }, 45000)

    return () => {
      clearTimeout(hideTimer)
      clearInterval(cycleInterval)
    }
  }, [])

  // Acende o texto por 8s sempre que um novo backup é registrado com sucesso
  useEffect(() => {
    if (lastSuccessTime > 0) {
      setIsTimedVisible(true)
      const t = setTimeout(() => {
        setIsTimedVisible(false)
      }, 8000)
      return () => {
        clearTimeout(t)
      }
    }
    return undefined
  }, [lastSuccessTime])

  const isTextVisible = isHovered || isUploading || isTimedVisible

  const backupDateTimeStr = useMemo(() => {
    if (!lastSuccessTime) return ''
    const d = new Date(lastSuccessTime)
    const day = String(d.getDate()).padStart(2, '0')
    const month = String(d.getMonth() + 1).padStart(2, '0')
    const year = String(d.getFullYear()).slice(-2)
    const hours = String(d.getHours()).padStart(2, '0')
    const minutes = String(d.getMinutes()).padStart(2, '0')
    return `${day}/${month}/${year} às ${hours}:${minutes}`
  }, [lastSuccessTime])

  const loadBackupStatus = useCallback(() => {
    const settings = (configStore as any).get('settings', {})
    const provider = settings.cloudBackupProvider || 'none'
    setCloudBackupProvider(provider)

    const lastSuccess = (configStore as any).get(
      'backup.lastSuccess',
      0
    ) as number
    const lastError = (configStore as any).get('backup.lastError', '') as string

    setLastSuccessTime(lastSuccess)
    setLastErrorMsg(lastError)

    if (window.api?.getCloudProviderStatus) {
      window.api
        .getCloudProviderStatus()
        .then((status) => {
          if (status?.connected && status.accountName) {
            setCloudAccountName(status.accountName)
          } else {
            setCloudAccountName('')
          }
        })
        .catch(() => {})
    }

    const visualStatus = computeCloudBackupVisualStatus({
      provider,
      lastSuccess,
      lastError
    })
    setBackupState(visualStatus.state)
    setDaysSinceBackup(visualStatus.daysSinceBackup)
  }, [])

  useEffect(() => {
    loadBackupStatus()

    const handleStateChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ uploading?: boolean }>
      if (
        customEvent.detail &&
        typeof customEvent.detail.uploading === 'boolean'
      ) {
        setIsUploading(customEvent.detail.uploading)
      }
      loadBackupStatus()
    }

    // Reavalia periodicamente os dias decorridos desde o último backup (0-3d verde, 4-6d amarelo, 7+d vermelho)
    const refreshInterval = setInterval(loadBackupStatus, 15 * 60 * 1000)

    window.addEventListener('backupStateChanged', handleStateChange)
    return () => {
      clearInterval(refreshInterval)
      window.removeEventListener('backupStateChanged', handleStateChange)
    }
  }, [loadBackupStatus])

  const handleCloudIconClick = async () => {
    if (cloudBackupProvider === 'none') {
      window.location.hash = '#/settings/backup'
      return
    }

    if (isUploading) return

    setIsUploading(true)
    ;(configStore as any).delete('backup.lastError')
    loadBackupStatus()

    try {
      await syncLocalStorageToBackend()

      const res = await window.api.uploadBackupToCloud()
      if (res.success) {
        // Success
      } else {
        // Error
      }
    } catch (err) {
      ;(configStore as any).set('backup.lastError', String(err))
    } finally {
      setIsUploading(false)
      loadBackupStatus()
      window.dispatchEvent(new Event('backupStateChanged'))
    }
  }

  const getCloudIconProps = () => {
    let color = 'rgba(255, 255, 255, 0.4)'
    let title = t(
      'backup.status.inactive',
      'Backup em nuvem inativo. Clique para configurar.'
    )
    let label = t(
      'backup.label.inactive',
      'Backup inativo (clique para configurar)'
    )

    if (isUploading) {
      title = t('backup.status.uploading', 'Enviando backup para a nuvem...')
      label = t('backup.label.uploading', 'Enviando backup para a nuvem...')
    } else {
      const daysText =
        daysSinceBackup === 0
          ? 'hoje'
          : daysSinceBackup === 1
            ? 'há 1 dia'
            : `há ${daysSinceBackup} dias`
      const lastSuccessStr = lastSuccessTime
        ? new Date(lastSuccessTime).toLocaleString()
        : t('backup.status.never', 'Nunca')
      const lastAttemptWarning = lastErrorMsg
        ? ` (${t('backup.status.last_attempt_error', 'Última tentativa automática falhou')}: ${lastErrorMsg})`
        : ''

      switch (backupState) {
        case 'error':
          color = '#ff1744'
          title = `${t('backup.status.error', 'Erro no último backup')}: ${lastErrorMsg || t('backup.status.unknown_error', 'Erro desconhecido')}. ${t('backup.status.retry', 'Clique para tentar novamente.')}`
          label = `${t('backup.label.error', 'Erro no backup')}: ${lastErrorMsg || t('backup.status.unknown_error', 'Erro desconhecido')}`
          break
        case 'overdue':
          color = '#ff1744'
          title = `${t('backup.status.overdue', 'Backup atrasado')} (${daysText} sem atualização). ${t('backup.status.last_success', 'Último sucesso')}: ${lastSuccessStr}.${lastAttemptWarning} ${t('backup.status.click_to_sync', 'Clique para sincronizar agora.')}`
          label = `${t('backup.label.overdue', 'Backup atrasado')} (${daysText})`
          break
        case 'warning':
          color = '#ffea00'
          title = `${t('backup.status.warning', 'Backup sem atualização')} (${daysText}). ${t('backup.status.last_success', 'Último sucesso')}: ${lastSuccessStr}.${lastAttemptWarning} ${t('backup.status.click_to_sync', 'Clique para sincronizar agora.')}`
          label = `${t('backup.label.warning', 'Sem backup')} (${daysText})`
          break
        case 'updated':
          color = '#00e676'
          title = `${t('backup.status.updated', 'Backup atualizado na nuvem')} (${daysText}). ${t('backup.status.last_success', 'Último sucesso')}: ${lastSuccessStr}.${lastAttemptWarning} ${t('backup.status.click_to_sync_again', 'Clique para fazer backup novamente.')}`
          label = `${t('backup.label.updated', 'Backup atualizado')} (${daysText})`
          break
        default:
          break
      }
    }

    return { color, title, label }
  }

  const {
    color: cloudColor,
    title: cloudTitle,
    label: cloudLabel
  } = getCloudIconProps()

  useEffect(() => {
    const timer = setTimeout(
      () => window.dispatchEvent(new Event('resize')),
      300
    )
    return () => clearTimeout(timer)
  }, [cardZoom])

  // ====================================================================
  // O FANTASMA SINCRONIZADO (Menu Contextual)
  // ====================================================================
  useEffect(() => {
    const overlay = document.createElement('div')
    overlay.id = 'heroic-menu-phantom-box'
    overlay.style.position = 'fixed'

    overlay.style.border = '2px solid #A9A9A9'
    overlay.style.backgroundColor = 'rgba(128, 128, 128, 0.4)'

    overlay.style.borderRadius = '4px'
    overlay.style.pointerEvents = 'none'
    overlay.style.zIndex = '9999999'
    overlay.style.transition = 'top 0.05s, left 0.05s'
    overlay.style.display = 'none'
    overlay.style.boxShadow = '0 0 10px rgba(128, 128, 128, 0.5)'
    document.body.appendChild(overlay)

    let menuIndex = 0
    let lastMenuNode: Element | null = null

    const getOpenMenu = () => {
      // Fast check: react-contexify only adds .contexify--show when active
      const visibleMenu = document.querySelector(
        '.contexify--show, .react-contexify.contexify--show, [role="menu"][aria-hidden="false"]'
      )
      if (!visibleMenu) return null

      const style = window.getComputedStyle(visibleMenu)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.opacity === '0'
      ) {
        return null
      }
      return visibleMenu
    }

    const getMenuItems = (menu: Element) => {
      return Array.from(
        menu.querySelectorAll(
          '.contexify_item:not([disabled]), .react-contexify__item:not([disabled]), [role="menuitem"]:not([disabled])'
        )
      ).filter((el) => {
        return (
          !el.classList.contains('contexify_separator') &&
          !el.classList.contains('react-contexify__separator')
        )
      })
    }

    let isUpdatingPhantom = false
    let phantomInterval: ReturnType<typeof setInterval> | null = null
    let consecutiveEmptyTicks = 0

    const updatePhantomBox = () => {
      // Fast check without getComputedStyle: if no open menu element exists, early exit in 0ms
      const quickCheck = document.querySelector(
        '.contexify--show, .react-contexify.contexify--show, [role="menu"][aria-hidden="false"]'
      )
      if (!quickCheck) {
        if (overlay.style.display !== 'none') {
          overlay.style.display = 'none'
        }
        lastMenuNode = null
        consecutiveEmptyTicks++
        // Suspende o timer após 2 ticks vazios quando nenhum menu está aberto (0% de CPU)
        if (consecutiveEmptyTicks >= 2 && phantomInterval) {
          clearInterval(phantomInterval)
          phantomInterval = null
        }
        return
      }

      consecutiveEmptyTicks = 0

      if (isUpdatingPhantom) return
      isUpdatingPhantom = true

      requestAnimationFrame(() => {
        isUpdatingPhantom = false
        const menu = getOpenMenu()
        if (!menu) {
          if (overlay.style.display !== 'none') {
            overlay.style.display = 'none'
          }
          lastMenuNode = null
          return
        }

        if (menu !== lastMenuNode) {
          menuIndex = 0
          lastMenuNode = menu
        }

        const items = getMenuItems(menu)
        if (items.length === 0) return

        if (menuIndex < 0) menuIndex = items.length - 1
        if (menuIndex >= items.length) menuIndex = 0

        const activeItem = items[menuIndex]
        const contentNode =
          activeItem.querySelector(
            '.contexify_itemContent, .react-contexify__item__content'
          ) || activeItem
        const rect = contentNode.getBoundingClientRect()

        if (rect.width > 0 && rect.height > 0) {
          const topStr = rect.top + 'px'
          const leftStr = rect.left + 'px'
          const widthStr = rect.width + 'px'
          const heightStr = rect.height + 'px'
          if (overlay.style.top !== topStr) overlay.style.top = topStr
          if (overlay.style.left !== leftStr) overlay.style.left = leftStr
          if (overlay.style.width !== widthStr) overlay.style.width = widthStr
          if (overlay.style.height !== heightStr)
            overlay.style.height = heightStr
          if (overlay.style.display !== 'block') overlay.style.display = 'block'
        }
      })
    }

    const startPhantomTracking = () => {
      consecutiveEmptyTicks = 0
      if (!phantomInterval) {
        phantomInterval = setInterval(updatePhantomBox, 100)
      }
      updatePhantomBox()
    }

    const handleMenuNav = (e: KeyboardEvent) => {
      startPhantomTracking()
      const menu = getOpenMenu()
      if (menu) {
        if (e.key === 'ArrowDown') {
          menuIndex++
          updatePhantomBox()
        } else if (e.key === 'ArrowUp') {
          menuIndex--
          updatePhantomBox()
        }
      }
    }

    const handleMouseMove = (e: MouseEvent) => {
      // Fast bypass when no menu is open
      if (
        !document.querySelector(
          '.contexify--show, .react-contexify.contexify--show, [role="menu"][aria-hidden="false"]'
        )
      ) {
        return
      }
      startPhantomTracking()
      const menu = getOpenMenu()
      if (!menu) return

      const items = getMenuItems(menu)
      items.forEach((item, index) => {
        if (item.contains(e.target as Node)) {
          if (menuIndex !== index) {
            menuIndex = index
            updatePhantomBox()
          }
        }
      })
    }

    const onContextMenuOpen = () => {
      startPhantomTracking()
      setTimeout(updatePhantomBox, 30)
    }

    const onPointerActivity = () => {
      if (phantomInterval) {
        setTimeout(updatePhantomBox, 60)
      }
    }

    window.addEventListener('keydown', handleMenuNav, { capture: true })
    window.addEventListener('mousemove', handleMouseMove, {
      capture: true,
      passive: true
    })
    window.addEventListener('contextmenu', onContextMenuOpen, { passive: true })
    window.addEventListener('pointerdown', onPointerActivity, { passive: true })

    // Se já houver menu aberto ao montar
    if (
      document.querySelector(
        '.contexify--show, .react-contexify.contexify--show, [role="menu"][aria-hidden="false"]'
      )
    ) {
      startPhantomTracking()
    }

    return () => {
      if (phantomInterval) {
        clearInterval(phantomInterval)
        phantomInterval = null
      }
      window.removeEventListener('keydown', handleMenuNav, { capture: true })
      window.removeEventListener('mousemove', handleMouseMove, {
        capture: true
      })
      window.removeEventListener('contextmenu', onContextMenuOpen)
      window.removeEventListener('pointerdown', onPointerActivity)
      if (document.body.contains(overlay)) document.body.removeChild(overlay)
    }
  }, [])
  // ====================================================================

  // ====================================================================
  // SEU MOTOR ORIGINAL DE NAVEGAÇÃO DE SETAS (INTACTO E PROTEGIDO)
  // ====================================================================
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMenuOpen = document.querySelector(
        '.contexify, .react-contexify, [role="menu"]'
      )
      if (isMenuOpen && window.getComputedStyle(isMenuOpen).display !== 'none')
        return

      if (navigateVirtualLibrary(e)) return

      const active = document.activeElement as HTMLElement
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key))
        return

      if (!active) return

      const activeRect = active.getBoundingClientRect()

      if (['INPUT', 'TEXTAREA'].includes(active.tagName)) {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return
      }
      if (
        ['SELECT'].includes(active.tagName) ||
        active.getAttribute('role') === 'combobox'
      ) {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') return
      }

      const getFocusables = () =>
        Array.from(
          document.querySelectorAll(
            'button, select, input, a, [role="button"], [role="checkbox"], [role="combobox"], [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => {
          const rect = el.getBoundingClientRect()
          return (
            rect.width > 0 &&
            rect.height > 0 &&
            window.getComputedStyle(el).display !== 'none' &&
            window.getComputedStyle(el).visibility !== 'hidden' &&
            !el.hasAttribute('disabled')
          )
        }) as HTMLElement[]

      const isGameCard =
        active.classList.contains('gameCard') ||
        active.classList.contains('gameListItem')
      const isInTopArea =
        !!active.closest('.Header') ||
        !!active.closest('.listing > div:first-child')
      const backToTop = document.getElementById('backToTopBtn')
      const goToBottom = document.getElementById('goToBottomBtn')
      const zoomMinus = document.getElementById('zoom-minus-btn')
      const zoomPlus = document.getElementById('zoom-plus-btn')

      const isBackToTopVisible =
        backToTop && window.getComputedStyle(backToTop).visibility === 'visible'
      const isGoToBottomVisible =
        goToBottom &&
        window.getComputedStyle(goToBottom).visibility === 'visible'
      const isZoomVisible =
        zoomMinus && window.getComputedStyle(zoomMinus).display !== 'none'

      const isFloatingBtn =
        active.id === 'zoom-minus-btn' ||
        active.id === 'zoom-plus-btn' ||
        active.id === 'backToTopBtn' ||
        active.id === 'goToBottomBtn'

      if (isFloatingBtn) {
        if (active.id === 'zoom-minus-btn') {
          if (e.key === 'ArrowRight') {
            e.preventDefault()
            e.stopPropagation()
            zoomPlus?.focus({ preventScroll: true })
            return
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault()
            e.stopPropagation()
            if (isGoToBottomVisible) {
              goToBottom.focus({ preventScroll: true })
            } else if (isBackToTopVisible) {
              backToTop.focus({ preventScroll: true })
            } else {
              const cards = Array.from(
                document.querySelectorAll('.gameCard, .gameListItem')
              ).filter(
                (el) => window.getComputedStyle(el).display !== 'none'
              ) as HTMLElement[]
              if (cards.length) cards[cards.length - 1].focus()
            }
            return
          }
        }

        if (active.id === 'zoom-plus-btn') {
          if (e.key === 'ArrowLeft') {
            e.preventDefault()
            e.stopPropagation()
            zoomMinus?.focus({ preventScroll: true })
            return
          }
          if (e.key === 'ArrowRight') {
            e.preventDefault()
            e.stopPropagation()
            if (isGoToBottomVisible) {
              goToBottom.focus({ preventScroll: true })
            } else if (isBackToTopVisible) {
              backToTop.focus({ preventScroll: true })
            }
            return
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault()
            e.stopPropagation()
            if (isGoToBottomVisible) {
              goToBottom.focus({ preventScroll: true })
            } else if (isBackToTopVisible) {
              backToTop.focus({ preventScroll: true })
            } else {
              const cards = Array.from(
                document.querySelectorAll('.gameCard, .gameListItem')
              ).filter(
                (el) => window.getComputedStyle(el).display !== 'none'
              ) as HTMLElement[]
              if (cards.length) cards[cards.length - 1].focus()
            }
            return
          }
        }

        if (active.id === 'goToBottomBtn') {
          if (e.key === 'ArrowUp') {
            e.preventDefault()
            e.stopPropagation()
            if (isBackToTopVisible) {
              backToTop.focus({ preventScroll: true })
            } else {
              const cards = Array.from(
                document.querySelectorAll('.gameCard, .gameListItem')
              ).filter(
                (el) => window.getComputedStyle(el).display !== 'none'
              ) as HTMLElement[]
              if (cards.length) cards[cards.length - 1].focus()
            }
            return
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            e.stopPropagation()
            if (isZoomVisible) {
              zoomPlus?.focus({ preventScroll: true })
            }
            return
          }
          if (e.key === 'ArrowLeft') {
            e.preventDefault()
            e.stopPropagation()
            if (isZoomVisible) {
              zoomPlus?.focus({ preventScroll: true })
            } else {
              const cards = Array.from(
                document.querySelectorAll('.gameCard, .gameListItem')
              ).filter(
                (el) => window.getComputedStyle(el).display !== 'none'
              ) as HTMLElement[]
              if (cards.length) cards[cards.length - 1].focus()
            }
            return
          }
        }

        if (active.id === 'backToTopBtn') {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            e.stopPropagation()
            if (isGoToBottomVisible) {
              goToBottom.focus({ preventScroll: true })
            } else if (isZoomVisible) {
              zoomPlus?.focus({ preventScroll: true })
            }
            return
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault()
            e.stopPropagation()
            const cards = Array.from(
              document.querySelectorAll('.gameCard, .gameListItem')
            ).filter(
              (el) => window.getComputedStyle(el).display !== 'none'
            ) as HTMLElement[]
            if (cards.length) cards[cards.length - 1].focus()
            return
          }
          if (e.key === 'ArrowLeft') {
            e.preventDefault()
            e.stopPropagation()
            const cards = Array.from(
              document.querySelectorAll('.gameCard, .gameListItem')
            ).filter(
              (el) => window.getComputedStyle(el).display !== 'none'
            ) as HTMLElement[]
            if (cards.length) cards[cards.length - 1].focus()
            return
          }
        }
      }

      if (isGameCard) {
        const allCards = Array.from(
          document.querySelectorAll('.gameCard, .gameListItem')
        ).filter(
          (el) => window.getComputedStyle(el).display !== 'none'
        ) as HTMLElement[]
        const currentIndex = allCards.indexOf(active)

        if (currentIndex !== -1) {
          let columns = 1
          if (allCards.length > 1) {
            const firstTop = allCards[0].getBoundingClientRect().top
            for (let i = 1; i < allCards.length; i++) {
              if (allCards[i].getBoundingClientRect().top > firstTop + 20) {
                columns = i
                break
              }
            }
            if (
              columns === 1 &&
              allCards[allCards.length - 1].getBoundingClientRect().top <=
                firstTop + 20
            ) {
              columns = allCards.length
            }
          }

          if (e.key === 'ArrowRight') {
            if (currentIndex + 1 < allCards.length) {
              e.preventDefault()
              e.stopPropagation()
              allCards[currentIndex + 1].focus({ preventScroll: true })
              allCards[currentIndex + 1].scrollIntoView({
                behavior: 'smooth',
                block: 'nearest'
              })
            }
            return
          }
          if (e.key === 'ArrowLeft') {
            if (currentIndex % columns !== 0) {
              e.preventDefault()
              e.stopPropagation()
              allCards[currentIndex - 1].focus({ preventScroll: true })
              allCards[currentIndex - 1].scrollIntoView({
                behavior: 'smooth',
                block: 'nearest'
              })
            }
            return
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            e.stopPropagation()
            const nextIndex = currentIndex + columns

            if (nextIndex < allCards.length) {
              allCards[nextIndex].focus({ preventScroll: true })
              allCards[nextIndex].scrollIntoView({
                behavior: 'smooth',
                block: 'nearest'
              })
            } else {
              const firstItemOfLastRow =
                Math.floor((allCards.length - 1) / columns) * columns

              if (currentIndex < firstItemOfLastRow) {
                allCards[allCards.length - 1].focus({ preventScroll: true })
                allCards[allCards.length - 1].scrollIntoView({
                  behavior: 'smooth',
                  block: 'nearest'
                })
              } else {
                const elementsBelow = getFocusables().filter(
                  (el) =>
                    el.getBoundingClientRect().top > activeRect.bottom - 20 &&
                    el.getBoundingClientRect().left > 200 &&
                    !el.closest('.gameCard') &&
                    !el.closest('.gameListItem') &&
                    !el.closest('#zoom-controls-container') &&
                    el.id !== 'backToTopBtn' &&
                    el.id !== 'goToBottomBtn'
                )

                if (elementsBelow.length > 0) {
                  elementsBelow.sort(
                    (a, b) =>
                      a.getBoundingClientRect().top -
                        b.getBoundingClientRect().top ||
                      a.getBoundingClientRect().left -
                        b.getBoundingClientRect().left
                  )
                  elementsBelow[0].focus({ preventScroll: true })
                  return
                }

                const btn = document.getElementById('backToTopBtn')
                const bottomBtn = document.getElementById('goToBottomBtn')
                const zoomBtn = document.getElementById('zoom-minus-btn')
                if (
                  btn &&
                  window.getComputedStyle(btn).visibility === 'visible'
                )
                  btn.focus({ preventScroll: true })
                else if (
                  bottomBtn &&
                  window.getComputedStyle(bottomBtn).visibility === 'visible'
                )
                  bottomBtn.focus({ preventScroll: true })
                else if (
                  zoomBtn &&
                  window.getComputedStyle(zoomBtn).display !== 'none'
                )
                  zoomBtn.focus({ preventScroll: true })
              }
            }
            return
          }
          if (e.key === 'ArrowUp') {
            if (currentIndex >= columns) {
              e.preventDefault()
              e.stopPropagation()
              allCards[currentIndex - columns].focus({ preventScroll: true })
              allCards[currentIndex - columns].scrollIntoView({
                behavior: 'smooth',
                block: 'nearest'
              })
              return
            }
          }
        }
      }

      const runGeometry = isInTopArea || (isGameCard && e.key === 'ArrowUp')

      if (runGeometry && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()

        const activeCX = activeRect.left + activeRect.width / 2

        let bestMatch: HTMLElement | null = null
        let bestScore = Infinity

        getFocusables().forEach((el) => {
          const rect = el.getBoundingClientRect()
          const cx = rect.left + rect.width / 2
          let score = Infinity
          const isInsideMainArea =
            !!el.closest('.Header') || !!el.closest('.listing')

          if (
            !isInsideMainArea ||
            el === active ||
            el.id.includes('zoom') ||
            el.id === 'backToTopBtn' ||
            el.id === 'goToBottomBtn'
          )
            return

          if (e.key === 'ArrowUp' && rect.top < activeRect.top - 5) {
            const dy = Math.max(0, activeRect.top - rect.bottom)
            const dx = Math.abs(activeCX - cx)
            score = dy * 20 + dx
          } else if (e.key === 'ArrowDown' && rect.top > activeRect.top + 5) {
            const dy = Math.max(0, rect.top - activeRect.bottom)
            const dx = Math.abs(activeCX - cx)
            score = dy * 20 + dx
          }

          if (score < bestScore) {
            bestScore = score
            bestMatch = el
          }
        })

        if (bestMatch) {
          ;(bestMatch as HTMLElement).focus({ preventScroll: true })
          if (
            (bestMatch as HTMLElement).classList.contains('gameCard') ||
            (bestMatch as HTMLElement).classList.contains('gameListItem')
          ) {
            ;(bestMatch as HTMLElement).scrollIntoView({
              behavior: 'smooth',
              block: 'nearest'
            })
          }
        } else if (e.key === 'ArrowUp' && isGameCard) {
          const topBtn = document.querySelector(
            '.Header input, .Header button'
          ) as HTMLElement
          if (topBtn) topBtn.focus({ preventScroll: true })
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown, { capture: true })
    return () =>
      window.removeEventListener('keydown', handleKeyDown, { capture: true })
  }, [])

  // ====================================================================
  // MÓDULO DOS BOTÕES B, X e Y (O MOTOR DEFINITIVO)
  // ====================================================================
  useEffect(() => {
    let _reqId: number
    let lastX = false
    let lastB = false
    let lastY = false

    const actionClearSelectionB = () => {
      // 1. Fechar configurações inline se abertas
      setShowInlineSettings(false)

      // 2. Fechar o expanded game card (HeroPanel) e desmarcar a capa selecionada
      setSelectedInlineGame(null)
      window.dispatchEvent(
        new CustomEvent('heroicSelectGameInline', {
          detail: { gameInfo: null }
        })
      )
      window.dispatchEvent(
        new CustomEvent('heroicSelectedGameChanged', {
          detail: { appName: null, runner: null }
        })
      )

      // 3. Desmarcar modo de edição em massa se estiver ativo
      window.dispatchEvent(
        new CustomEvent('heroicToggleMassEdit', { detail: { active: false } })
      )

      // 4. Remover foco do elemento ativo
      const active = document.activeElement as HTMLElement
      if (
        active &&
        (active.classList.contains('gameCard') ||
          active.classList.contains('gameListItem') ||
          active.closest('.gameCard') ||
          active.closest('.gameListItem'))
      ) {
        active.blur()
        document.body.focus()
      }
    }

    const actionFocusStoreX = () => {
      const dropdowns = Array.from(
        document.querySelectorAll(
          '[class*="select__control"], select, [role="combobox"]'
        )
      ).filter((el) => {
        const rect = el.getBoundingClientRect()
        return (
          rect.top > window.innerHeight * 0.4 &&
          !el.closest('.Header') &&
          rect.width > 0
        )
      })

      if (dropdowns.length > 0) {
        dropdowns.sort(
          (a, b) =>
            a.getBoundingClientRect().left - b.getBoundingClientRect().left
        )
        const target = dropdowns[dropdowns.length - 1] as HTMLElement

        const innerInput = target.querySelector('input')
        if (innerInput) {
          innerInput.focus({ preventScroll: true })
          innerInput.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'ArrowDown',
              code: 'ArrowDown',
              keyCode: 40,
              bubbles: true
            })
          )
        } else {
          target.focus({ preventScroll: true })
          target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
        }
      }
    }

    const actionPlayY = () => {
      const active = document.activeElement as HTMLElement
      if (
        active &&
        (active.classList.contains('gameCard') ||
          active.classList.contains('gameListItem') ||
          active.hasAttribute('data-sn-focusable'))
      ) {
        active.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            code: 'Enter',
            keyCode: 13,
            bubbles: true
          })
        )
      }
    }

    const handleKeyboard = (e: KeyboardEvent) => {
      if (!e.isTrusted) return

      if (e.key === 'Escape') {
        if (
          ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName || '')
        ) {
          ;(document.activeElement as HTMLElement)?.blur()
          return
        }
        e.preventDefault()
        actionClearSelectionB()
        return
      }

      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName || ''))
        return

      if (e.key.toLowerCase() === 'x') {
        e.preventDefault()
        actionFocusStoreX()
      } else if (e.key === 'Backspace' || e.key.toLowerCase() === 'b') {
        e.preventDefault()
        actionClearSelectionB()
      } else if (e.key.toLowerCase() === 'y') {
        e.preventDefault()
        actionPlayY()
      }
    }

    let gamepadInterval: ReturnType<typeof setInterval> | null = null

    const checkConnectedGamepads = () => {
      try {
        const list = navigator.getGamepads ? navigator.getGamepads() : []
        let count = 0
        for (const gp of list) {
          if (gp && gp.connected) count++
        }
        return count
      } catch {
        return 0
      }
    }

    const pollGamepad = () => {
      try {
        const gamepads = navigator.getGamepads ? navigator.getGamepads() : []
        let gpX = false
        let gpB = false
        let gpY = false
        let foundAny = false

        for (const gp of gamepads) {
          if (gp && gp.connected && gp.buttons) {
            foundAny = true
            if (gp.buttons[2] && gp.buttons[2].pressed) gpX = true // X = 2
            if (gp.buttons[1] && gp.buttons[1].pressed) gpB = true // B = 1
            if (gp.buttons[3] && gp.buttons[3].pressed) gpY = true // Y = 3
          }
        }

        // Se todos os controles desconectaram silenciosamente, desliga o loop
        if (!foundAny && gamepadInterval) {
          stopGamepadPolling()
          return
        }

        if (gpB && !lastB) actionClearSelectionB()
        if (gpX && !lastX) actionFocusStoreX()
        if (gpY && !lastY) actionPlayY()

        lastB = gpB
        lastX = gpX
        lastY = gpY
      } catch {
        // Gamepad API not available or error polling
      }
    }

    const startGamepadPolling = () => {
      if (gamepadInterval) return
      pollGamepad()
      // Intervalo adaptativo de 50ms (20 FPS): resposta instantânea para botões e 0% de sobrecarga de CPU
      gamepadInterval = setInterval(pollGamepad, 50)
    }

    const stopGamepadPolling = () => {
      if (gamepadInterval) {
        clearInterval(gamepadInterval)
        gamepadInterval = null
      }
      lastB = false
      lastX = false
      lastY = false
    }

    const onGamepadConnected = () => {
      if (checkConnectedGamepads() > 0) {
        startGamepadPolling()
      }
    }

    const onGamepadDisconnected = () => {
      if (checkConnectedGamepads() === 0) {
        stopGamepadPolling()
      }
    }

    // Inicialização segura: só ativa polling se realmente houver controle conectado
    if (checkConnectedGamepads() > 0) {
      startGamepadPolling()
    }

    window.addEventListener('keydown', handleKeyboard, { capture: true })
    window.addEventListener('gamepadconnected', onGamepadConnected)
    window.addEventListener('gamepaddisconnected', onGamepadDisconnected)

    return () => {
      window.removeEventListener('keydown', handleKeyboard, { capture: true })
      window.removeEventListener('gamepadconnected', onGamepadConnected)
      window.removeEventListener('gamepaddisconnected', onGamepadDisconnected)
      stopGamepadPolling()
    }
  }, [])
  // ====================================================================

  let initialStoresfilters: StoresFilters
  const storesFiltersString = storage.getItem('storesFilters')
  if (storesFiltersString) {
    initialStoresfilters = JSON.parse(storesFiltersString) as StoresFilters
  } else {
    const storedCategory = (storage.getItem('category') as Category) || 'all'
    initialStoresfilters = {
      legendary: epicCategories.includes(storedCategory),
      gog: gogCategories.includes(storedCategory),
      nile: amazonCategories.includes(storedCategory),
      sideload: sideloadedCategories.includes(storedCategory),
      zoom: zoom.enabled && zoomCategories.includes(storedCategory)
    }
  }

  const [storesFilters, setStoresFilters_] =
    useState<StoresFilters>(initialStoresfilters)

  const setStoresFilters = (newFilters: StoresFilters) => {
    storage.setItem('storesFilters', JSON.stringify(newFilters))
    setStoresFilters_(newFilters)
  }

  const [activeStoreFilter, setActiveStoreFilter] = useState<string | null>(
    () => localStorage.getItem('heroic_active_store_filter')
  )
  const activeStoreFilterRef = useRef<string | null>(activeStoreFilter)
  useEffect(() => {
    activeStoreFilterRef.current = activeStoreFilter
  }, [activeStoreFilter])

  const initialStoreSettings = useMemo(() => {
    return loadStoreFilterSettings(activeStoreFilter)
  }, [])

  const [platformsFilters, setPlatformsFilters_] = useState<PlatformsFilters>(
    initialStoreSettings.platformsFilters
  )

  const setPlatformsFilters = (newFilters: PlatformsFilters) => {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      platformsFilters: newFilters
    })
    setPlatformsFilters_(newFilters)
  }

  const [filterText, setFilterText] = useState('')

  const [showHidden, setShowHidden] = useState<boolean>(
    initialStoreSettings.showHidden
  )
  const handleShowHidden = (value: boolean) => {
    saveStoreFilterSettings(activeStoreFilterRef.current, { showHidden: value })
    setShowHidden(value)
  }

  const [showFavouritesLibrary, setShowFavourites] = useState<boolean>(
    initialStoreSettings.showFavourites
  )
  const handleShowFavourites = (value: boolean) => {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      showFavourites: value
    })
    setShowFavourites(value)
  }

  const [showInstalledOnly, setShowInstalledOnly] = useState<boolean>(
    initialStoreSettings.showInstalledOnly
  )
  const handleShowInstalledOnly = (value: boolean) => {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      showInstalledOnly: value
    })
    setShowInstalledOnly(value)
  }

  const [showNonAvailable, setShowNonAvailable] = useState<boolean>(
    initialStoreSettings.showNonAvailable
  )
  const handleShowNonAvailable = (value: boolean) => {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      showNonAvailable: value
    })
    setShowNonAvailable(value)
  }

  const [showSupportOfflineOnly, setSupportOfflineOnly] = useState<boolean>(
    initialStoreSettings.showSupportOfflineOnly
  )
  const handleShowSupportOfflineOnly = (value: boolean) => {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      showSupportOfflineOnly: value
    })
    setSupportOfflineOnly(value)
  }

  const [showThirdPartyManagedOnly, setShowThirdPartyManagedOnly] =
    useState<boolean>(initialStoreSettings.showThirdPartyManagedOnly)
  const handleShowThirdPartyOnly = (value: boolean) => {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      showThirdPartyManagedOnly: value
    })
    setShowThirdPartyManagedOnly(value)
  }

  const [showUpdatesOnly, setShowUpdatesOnly] = useState<boolean>(
    initialStoreSettings.showUpdatesOnly
  )
  const handleShowUpdatesOnly = (value: boolean) => {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      showUpdatesOnly: value
    })
    setShowUpdatesOnly(value)
  }

  const [selectedDrives, setSelectedDrives] = useState<string[]>(
    initialStoreSettings.selectedDrives || []
  )
  const handleSetSelectedDrives = (drives: string[]) => {
    const normalized = Array.from(
      new Set(drives.map((d) => d.trim().toUpperCase()).filter(Boolean))
    )
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      selectedDrives: normalized
    })
    setSelectedDrives(normalized)
  }

  const [storageDrives, setStorageDrives] = useState<StorageDrive[]>([])
  useEffect(() => {
    let active = true
    const fetchDrives = async () => {
      try {
        if (window.api?.getAvailableStorageDrives) {
          const list = await window.api.getAvailableStorageDrives()
          if (active && Array.isArray(list)) {
            setStorageDrives(list)
          }
        }
      } catch {}
    }
    void fetchDrives()
    const onRefresh = () => void fetchDrives()
    window.addEventListener('refreshLibrary', onRefresh)
    return () => {
      active = false
      window.removeEventListener('refreshLibrary', onRefresh)
    }
  }, [])

  const [showCategories, setShowCategories] = useState(false)

  // ====================================================================
  // NOVO ESCUTADOR PARA O FILTRO LIMPO (Sem tocar no Heroic original)
  // ====================================================================
  const [showUnclassifiedOnly, setShowUnclassifiedOnly] = useState(false)
  const [showDuplicatesOnly, setShowDuplicatesOnly] = useState(false)

  useEffect(() => {
    const handleUnclassifiedFilter = (e: Event) => {
      const customEvent = e as CustomEvent<{ active: boolean }>
      const isActive = customEvent.detail?.active || false
      setShowUnclassifiedOnly(isActive)

      if (isActive) {
        setShowDuplicatesOnly(false)
        localStorage.removeItem('heroic_active_store_filter')
        setActiveStoreFilter(null)
        window.dispatchEvent(
          new CustomEvent('heroicFilterChanged', {
            detail: { storeFilter: null }
          })
        )
      }
    }
    const handleDuplicatesFilter = (e: Event) => {
      const customEvent = e as CustomEvent<{ active: boolean }>
      const isActive = customEvent.detail?.active || false
      setShowDuplicatesOnly(isActive)

      if (isActive) {
        setShowUnclassifiedOnly(false)
        localStorage.removeItem('heroic_active_store_filter')
        setActiveStoreFilter(null)
        window.dispatchEvent(
          new CustomEvent('heroicFilterChanged', {
            detail: { storeFilter: null }
          })
        )
      }
    }

    window.addEventListener(
      'heroicToggleUnclassifiedFilter',
      handleUnclassifiedFilter
    )
    window.addEventListener(
      'heroicToggleDuplicatesFilter',
      handleDuplicatesFilter
    )
    return () => {
      window.removeEventListener(
        'heroicToggleUnclassifiedFilter',
        handleUnclassifiedFilter
      )
      window.removeEventListener(
        'heroicToggleDuplicatesFilter',
        handleDuplicatesFilter
      )
    }
  }, [])

  const [duplicatesVersion, setDuplicatesVersion] = useState(0)
  const [showPlaytestsAndDemos, setShowPlaytestsAndDemos] = useState<boolean>(
    initialStoreSettings.showPlaytestsAndDemos
  )
  const handleSetShowPlaytestsAndDemos = (val: boolean) => {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      showPlaytestsAndDemos: val
    })
    setShowPlaytestsAndDemos(val)
    window.dispatchEvent(new Event('heroicPlaytestsFilterChanged'))
  }

  useEffect(() => {
    const handleDupChange = () => setDuplicatesVersion((v) => v + 1)

    window.addEventListener('heroicDuplicatesChanged', handleDupChange)
    return () => {
      window.removeEventListener('heroicDuplicatesChanged', handleDupChange)
    }
  }, [])
  // ====================================================================

  const [selectedInlineGame, setSelectedInlineGame] = useState<GameInfo | null>(
    null
  )
  const [showInlineSettings, setShowInlineSettings] = useState(false)
  const [openedFromDownloads, setOpenedFromDownloads] = useState(false)
  const transientInlineGameRef = useRef(false)

  useEffect(() => {
    const handleSelectInlineGame = (e: Event) => {
      const customEvent = e as CustomEvent<{ game: GameInfo | null }>
      transientInlineGameRef.current = false
      setOpenedFromDownloads(false)
      if (customEvent.detail?.game) {
        setSelectedInlineGame(customEvent.detail.game)
      } else {
        setSelectedInlineGame(null)
        setShowInlineSettings(false)
      }
    }
    window.addEventListener('heroicSelectInlineGame', handleSelectInlineGame)
    return () =>
      window.removeEventListener(
        'heroicSelectInlineGame',
        handleSelectInlineGame
      )
  }, [])

  // ====================================================================
  // EDIÇÃO EM MASSA / SEM CLASSIFICAÇÃO / DUPLICADOS: EXIBIÇÃO IMEDIATA
  // Ao entrar em um desses modos, sai de onde estiver (painel da capa à
  // esquerda, configurações inline, rolagem, foco em uma capa) e mostra o
  // conteúdo da página clicada no topo, já com o foco nela.
  // ====================================================================
  const [isMassEditActive, setIsMassEditActive] = useState(false)

  useEffect(() => {
    const handleMassEditToggle = (e: Event) => {
      const customEvent = e as CustomEvent<{ active: boolean }>
      const isActive = !!customEvent.detail?.active
      setIsMassEditActive(isActive)
      if (!isActive) return

      setShowInlineSettings(false)
      setSelectedInlineGame(null)

      const active = document.activeElement as HTMLElement | null
      if (
        active &&
        (active.closest('.gameCard') || active.closest('.gameListItem'))
      ) {
        active.blur()
      }

      const scrollArea = document.getElementById('games-scroll-area')
      if (scrollArea) scrollArea.scrollTop = 0

      requestAnimationFrame(() => {
        const area = document.getElementById('games-scroll-area')
        if (area) area.scrollTop = 0
        const panelButton = area?.querySelector<HTMLElement>(
          '[data-mass-edit-panel] button'
        )
        panelButton?.focus({ preventScroll: true })
      })
    }
    window.addEventListener('heroicToggleMassEdit', handleMassEditToggle)
    return () =>
      window.removeEventListener('heroicToggleMassEdit', handleMassEditToggle)
  }, [])

  const [showAlphabetFilter, setShowAlphabetFilter] = useState<boolean>(
    initialStoreSettings.showAlphabetFilter
  )
  const handleToggleAlphabetFilter = () => {
    const newValue = !showAlphabetFilter
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      showAlphabetFilter: newValue
    })
    setShowAlphabetFilter(newValue)
  }
  const [alphabetFilterLetter, setAlphabetFilterLetter] = useState<
    string | null
  >(initialStoreSettings.alphabetFilterLetter)
  const handleSetAlphabetFilterLetter = (letter: string | null) => {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      alphabetFilterLetter: letter
    })
    setAlphabetFilterLetter(letter)
  }

  const [sortDescending, setSortDescending] = useState<boolean>(
    initialStoreSettings.sortDescending
  )
  function handleSortDescending(value: boolean) {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      sortDescending: value
    })
    setSortDescending(value)
  }

  const [sortInstalled, setSortInstalled] = useState<boolean>(
    initialStoreSettings.sortInstalled
  )
  function handleSortInstalled(value: boolean) {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      sortInstalled: value
    })
    setSortInstalled(value)
  }

  const [sortByRecent, setSortByRecent] = useState<boolean>(
    initialStoreSettings.sortByRecent
  )
  function handleSortByRecent(value: boolean) {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      sortByRecent: value
    })
    setSortByRecent(value)
  }

  const [sortByMostPlayed, setSortByMostPlayed] = useState<boolean>(
    initialStoreSettings.sortByMostPlayed
  )
  function handleSortByMostPlayed(value: boolean) {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      sortByMostPlayed: value
    })
    setSortByMostPlayed(value)
  }

  const [sortByNewlyAdded, setSortByNewlyAdded] = useState<boolean>(
    initialStoreSettings.sortByNewlyAdded
  )
  function handleSortByNewlyAdded(value: boolean) {
    saveStoreFilterSettings(activeStoreFilterRef.current, {
      sortByNewlyAdded: value
    })
    setSortByNewlyAdded(value)
  }

  const [showNewlyAddedOnly, setShowNewlyAddedOnly] = useState<boolean>(false)
  const [newGamesMap, setNewGamesMap] = useState<NewGamesMap>(() =>
    getNewGamesMap()
  )

  useEffect(() => {
    const handleNewGames = (e: CustomEvent<NewGamesMap>) => {
      if (e.detail) setNewGamesMap(e.detail)
    }
    window.addEventListener(
      'heroicNewGamesChanged',
      handleNewGames as EventListener
    )
    return () =>
      window.removeEventListener(
        'heroicNewGamesChanged',
        handleNewGames as EventListener
      )
  }, [])

  const backToTopElement = useRef<HTMLButtonElement | null>(null)
  const goToBottomElement = useRef<HTMLButtonElement | null>(null)

  const [assignments, setAssignments] = useState<Record<string, string>>(
    () =>
      JSON.parse(
        localStorage.getItem('heroic_game_assignments') || '{}'
      ) as Record<string, string>
  )

  useEffect(() => {
    const handleFilterChange = (e?: Event) => {
      const customEvent = e as CustomEvent<{ storeFilter?: string | null }>
      const storeFilter =
        customEvent?.detail?.storeFilter !== undefined
          ? customEvent.detail.storeFilter
          : localStorage.getItem('heroic_active_store_filter')

      setActiveStoreFilter(storeFilter)
      activeStoreFilterRef.current = storeFilter
      setShowNewlyAddedOnly(false)

      // Restaura instantaneamente (0ms) todos os filtros e ordenações exclusivos desta aba/loja
      const storeSettings = loadStoreFilterSettings(storeFilter)

      setShowInstalledOnly(storeSettings.showInstalledOnly)
      setShowFavourites(storeSettings.showFavourites)
      setShowHidden(storeSettings.showHidden)
      setShowNonAvailable(storeSettings.showNonAvailable)
      setSupportOfflineOnly(storeSettings.showSupportOfflineOnly)
      setShowThirdPartyManagedOnly(storeSettings.showThirdPartyManagedOnly)
      setShowUpdatesOnly(storeSettings.showUpdatesOnly)
      setPlatformsFilters_(storeSettings.platformsFilters)
      setSortDescending(storeSettings.sortDescending)
      setSortInstalled(storeSettings.sortInstalled)
      setSortByRecent(storeSettings.sortByRecent)
      setSortByMostPlayed(storeSettings.sortByMostPlayed)
      setSortByNewlyAdded(storeSettings.sortByNewlyAdded)
      setShowAlphabetFilter(storeSettings.showAlphabetFilter)
      setAlphabetFilterLetter(storeSettings.alphabetFilterLetter)
      setShowPlaytestsAndDemos(storeSettings.showPlaytestsAndDemos)
      setSelectedDrives(storeSettings.selectedDrives || [])

      if (storeFilter) {
        setShowUnclassifiedOnly(false)
        window.dispatchEvent(
          new CustomEvent('heroicToggleUnclassifiedFilter', {
            detail: { active: false }
          })
        )
      }
    }
    const handleAssignmentsChange = () =>
      setAssignments(
        JSON.parse(
          localStorage.getItem('heroic_game_assignments') || '{}'
        ) as Record<string, string>
      )

    window.addEventListener('heroicFilterChanged', handleFilterChange)
    window.addEventListener('gameAssignmentsChanged', handleAssignmentsChange)

    return () => {
      window.removeEventListener('heroicFilterChanged', handleFilterChange)
      window.removeEventListener(
        'gameAssignmentsChanged',
        handleAssignmentsChange
      )
    }
  }, [])

  useEffect(() => {
    const scrollPosition = parseInt(storage?.getItem('scrollPosition') || '0')
    const scrollArea = document.getElementById('games-scroll-area')

    let debounceTimer: NodeJS.Timeout | null = null
    const storeScrollPosition = (e: Event) => {
      const target = e.target as HTMLDivElement
      if (!target) return
      const top = target.scrollTop
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        storage?.setItem('scrollPosition', top.toString())
      }, 150)
    }

    if (scrollArea) {
      scrollArea.addEventListener('scroll', storeScrollPosition, {
        passive: true
      })
      requestAnimationFrame(() => {
        if (scrollPosition > 0 && scrollArea) {
          scrollArea.scrollTo(0, scrollPosition)
        }
      })
    }

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer)
      if (scrollArea)
        scrollArea.removeEventListener('scroll', storeScrollPosition)
    }
  }, [])

  useEffect(() => {
    const btn = document.getElementById('backToTopBtn')
    const bottomBtn = document.getElementById('goToBottomBtn')
    const scrollArea = document.getElementById('games-scroll-area')

    let rafId: number | null = null
    const updateButtons = (
      top: number,
      scrollHeight: number,
      clientHeight: number
    ) => {
      const isScrolledPast = top > 450
      if (btn) {
        btn.style.visibility = isScrolledPast ? 'visible' : 'hidden'
      }
      if (bottomBtn) {
        const isScrollable = scrollHeight > clientHeight
        const isNearBottom = top + clientHeight > scrollHeight - 450
        bottomBtn.style.visibility =
          isScrolledPast && isScrollable && !isNearBottom ? 'visible' : 'hidden'
      }
    }

    const scrollCallback = (e: Event) => {
      const target = e.target as HTMLDivElement
      if (!target) return
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        updateButtons(
          target.scrollTop,
          target.scrollHeight,
          target.clientHeight
        )
      })
    }

    if (scrollArea) {
      scrollArea.addEventListener('scroll', scrollCallback, { passive: true })
      requestAnimationFrame(() => {
        if (scrollArea) {
          updateButtons(
            scrollArea.scrollTop,
            scrollArea.scrollHeight,
            scrollArea.clientHeight
          )
        }
      })
    } else {
      if (btn) {
        btn.style.visibility = 'hidden'
      }
      if (bottomBtn) {
        bottomBtn.style.visibility = 'hidden'
      }
    }

    return () => {
      if (scrollArea) scrollArea.removeEventListener('scroll', scrollCallback)
    }
  }, [showInlineSettings])

  const prevShowInlineSettingsRef = useRef(showInlineSettings)

  useEffect(() => {
    if (
      prevShowInlineSettingsRef.current &&
      !showInlineSettings &&
      selectedInlineGame
    ) {
      setTimeout(() => {
        const scrollArea = document.getElementById('games-scroll-area')
        if (scrollArea) {
          const card = scrollArea.querySelector(
            `[data-app-name="${selectedInlineGame.app_name}"]`
          ) as HTMLElement
          if (card) {
            card.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
          }
        }
      }, 50)
    }
    prevShowInlineSettingsRef.current = showInlineSettings
  }, [showInlineSettings, selectedInlineGame])

  const backToTop = () => {
    const scrollArea = document.getElementById('games-scroll-area')
    if (scrollArea) {
      if (
        !scrollArea.dispatchEvent(
          new Event(LIBRARY_GO_TO_START_EVENT, { cancelable: true })
        )
      )
        return
      scrollArea.scrollTo({ top: 0, behavior: 'smooth' })
      setTimeout(() => {
        const firstCard = scrollArea.querySelector(
          '[data-sn-focusable="true"], .gameCard'
        ) as HTMLElement
        if (firstCard) {
          firstCard.focus({ preventScroll: true })
        }
      }, 50)
    }
  }

  const goToBottom = () => {
    const scrollArea = document.getElementById('games-scroll-area')
    if (scrollArea) {
      // The virtual list jumps directly and mounts only the destination rows.
      if (
        !scrollArea.dispatchEvent(
          new Event(LIBRARY_GO_TO_END_EVENT, { cancelable: true })
        )
      )
        return
      scrollArea.scrollTo({ top: scrollArea.scrollHeight, behavior: 'smooth' })
      setTimeout(() => {
        const cards = scrollArea.querySelectorAll(
          '[data-sn-focusable="true"], .gameCard'
        )
        const lastCard = cards[cards.length - 1] as HTMLElement
        if (lastCard) {
          lastCard.focus({ preventScroll: true })
        }
      }, 50)
    }
  }

  // Listen to selection mode changes reactively
  useEffect(() => {
    const handleModeChange = () => {
      const active = localStorage.getItem('heroic_use_inline_panel') !== 'false'
      if (!active) {
        setSelectedInlineGame(null)
      }
    }
    window.addEventListener('heroicUseInlinePanelChanged', handleModeChange)
    return () =>
      window.removeEventListener(
        'heroicUseInlinePanelChanged',
        handleModeChange
      )
  }, [])

  // Listen to select game inline events
  useEffect(() => {
    const handleSelectGame = (e: Event) => {
      const customEvent = e as CustomEvent<{ gameInfo: GameInfo | null }>
      const game = customEvent.detail?.gameInfo
      transientInlineGameRef.current = false
      setOpenedFromDownloads(false)
      if (!game) {
        setSelectedInlineGame(null)
        setShowInlineSettings(false)
        return
      }
      setSelectedInlineGame((current) => {
        if (
          current?.app_name === game.app_name &&
          current?.runner === game.runner
        ) {
          return null
        }
        return game
      })
    }
    window.addEventListener('heroicSelectGameInline', handleSelectGame)
    return () =>
      window.removeEventListener('heroicSelectGameInline', handleSelectGame)
  }, [])

  // Notify cards when active selection changes
  const prevSelectedRef = useRef<{
    appName: string | null
    runner: Runner | null
  }>({
    appName: null,
    runner: null
  })

  useEffect(() => {
    const currentAppName = selectedInlineGame?.app_name || null
    const currentRunner = selectedInlineGame?.runner || null

    window.dispatchEvent(
      new CustomEvent('heroicSelectedGameChanged', {
        detail: {
          appName: currentAppName,
          runner: currentRunner
        }
      })
    )

    // Only close settings if the selected game has actually changed to a DIFFERENT game (or null)
    if (
      currentAppName !== prevSelectedRef.current.appName ||
      currentRunner !== prevSelectedRef.current.runner
    ) {
      if ((window as any).heroicKeepInlineSettingsOpen) {
        ;(window as any).heroicKeepInlineSettingsOpen = false
      } else {
        setShowInlineSettings(false)
      }
    }

    prevSelectedRef.current = { appName: currentAppName, runner: currentRunner }
  }, [selectedInlineGame])

  const handleModal = useCallback(
    (appName: string, runner: Runner, gameInfo?: GameInfo) => {
      if (gameInfo) {
        setSelectedInlineGame((current) => {
          if (current?.app_name === appName && current?.runner === runner) {
            return null
          }
          return gameInfo
        })
      }
    },
    []
  )

  const installing: string[] = useMemo(
    () =>
      (libraryStatus as { status: string; appName: string }[])
        .filter((st) => st.status === 'installing')
        .map((st) => st.appName),
    [libraryStatus]
  )

  const filterByPlatform = useCallback(
    (library: GameInfo[]) => {
      if (!library) {
        return []
      }

      let displayedPlatforms: string[] = []
      if (platformsFilters['win']) displayedPlatforms.push('win')
      if (platformsFilters['mac'] && platform === 'darwin')
        displayedPlatforms.push('mac')
      if (platformsFilters['linux'] && platform === 'linux')
        displayedPlatforms.push('linux')
      if (platformsFilters['browser']) displayedPlatforms.push('browser')

      if (!displayedPlatforms.length) {
        displayedPlatforms = Object.keys(platformsFilters)
      }

      if (displayedPlatforms.includes('win')) displayedPlatforms.push('windows')
      if (displayedPlatforms.includes('mac'))
        displayedPlatforms.push('osx', 'Mac')

      return library.filter((game) => {
        let gamePlatforms: string[] = []

        if (game?.is_installed) {
          gamePlatforms = [game?.install?.platform?.toLowerCase() || 'windows']
        } else {
          if (game.is_linux_native && platform === 'linux') {
            gamePlatforms.push('linux')
          }
          if (game.is_mac_native && platform === 'darwin') {
            gamePlatforms.push('mac')
          }
          gamePlatforms.push('windows')
        }
        return gamePlatforms.some((plat) => displayedPlatforms.includes(plat))
      })
    },
    [platformsFilters, platform]
  )

  const showRecentGames = libraryTopSection.startsWith('recently_played')

  const favouriteGamesList = useMemo(() => {
    if (showHidden) {
      return favouriteGames.list
    }

    const hiddenAppNames = new Set(
      hiddenGames.list.map((hidden: HiddenGame) => String(hidden?.appName))
    )

    return favouriteGames.list.filter(
      (game) => !hiddenAppNames.has(String(game.appName))
    )
  }, [favouriteGames, showHidden, hiddenGames])

  const showFavourites =
    libraryTopSection === 'favourites' && !!favouriteGamesList.length

  const favourites = useMemo(() => {
    const tempArray: GameInfo[] = []
    if (showFavourites || showFavouritesLibrary) {
      const favouriteAppNames = favouriteGamesList.map(
        (favourite: FavouriteGame) => favourite.appName
      )
      epic.library.forEach((game) => {
        if (favouriteAppNames.includes(game.app_name)) tempArray.push(game)
      })
      gog.library.forEach((game) => {
        if (favouriteAppNames.includes(game.app_name)) tempArray.push(game)
      })
      sideloadedLibrary.forEach((game) => {
        if (favouriteAppNames.includes(game.app_name)) tempArray.push(game)
      })
      amazon.library.forEach((game) => {
        if (favouriteAppNames.includes(game.app_name)) tempArray.push(game)
      })
      zoom.library.forEach((game) => {
        if (favouriteAppNames.includes(game.app_name)) tempArray.push(game)
      })
      steam.library.forEach((game: GameInfo) => {
        if (favouriteAppNames.includes(game.app_name)) tempArray.push(game)
      })
    }
    return tempArray.sort((a, b) => {
      const gameA = a.title.toUpperCase().replace('THE ', '')
      const gameB = b.title.toUpperCase().replace('THE ', '')
      return gameA.localeCompare(gameB)
    })
  }, [
    showFavourites,
    showFavouritesLibrary,
    favouriteGamesList,
    epic,
    gog,
    amazon,
    sideloadedLibrary,
    zoom,
    steam
  ])

  const favouritesIds = useMemo(() => {
    return favourites.map((game) => `${game.app_name}_${game.runner}`)
  }, [favourites])

  const makeLibrary = useCallback(() => {
    const raw = [
      ...(sideloadedLibrary ?? []),
      ...(epic.library ?? []),
      ...(gog.library ?? []),
      ...(amazon.library ?? []),
      ...(zoom.library ?? []),
      ...(steam.library ?? [])
    ]
    const seen = new Set<string>()
    return raw.filter((game) => {
      const key = `${game.app_name}_${game.runner}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [
    epic.library,
    gog.library,
    amazon.library,
    zoom.library,
    steam.library,
    sideloadedLibrary
  ])

  // Keep selectedInlineGame synchronized with the latest library data
  useEffect(() => {
    if (!selectedInlineGame) return

    const allGames = makeLibrary()
    const latestGame = allGames.find(
      (g) =>
        g.app_name === selectedInlineGame.app_name &&
        g.runner === selectedInlineGame.runner
    )

    const isHidden =
      !showHidden &&
      hiddenGames.list.some(
        (h: HiddenGame) =>
          String(h?.appName) === String(selectedInlineGame.app_name)
      )

    if (latestGame && !isHidden) {
      transientInlineGameRef.current = false
      if (
        latestGame.title !== selectedInlineGame.title ||
        latestGame.overrides?.title !== selectedInlineGame.overrides?.title ||
        latestGame.art_cover !== selectedInlineGame.art_cover ||
        latestGame.overrides?.art_cover !==
          selectedInlineGame.overrides?.art_cover ||
        latestGame.art_square !== selectedInlineGame.art_square ||
        latestGame.overrides?.art_square !==
          selectedInlineGame.overrides?.art_square ||
        latestGame.is_installed !== selectedInlineGame.is_installed ||
        JSON.stringify(latestGame.install) !==
          JSON.stringify(selectedInlineGame.install)
      ) {
        setSelectedInlineGame(latestGame)
      }
    } else if (!transientInlineGameRef.current) {
      setSelectedInlineGame(null)
      setShowInlineSettings(false)
    }
  }, [
    epic,
    gog,
    sideloadedLibrary,
    amazon,
    zoom,
    steam,
    selectedInlineGame,
    makeLibrary,
    showHidden,
    hiddenGames
  ])

  // Abre diretamente as Configurações inline de um jogo quando clicado em Downloads (ou outra tela)
  useEffect(() => {
    const openTarget = (target: OpenGameInlineSettingsTarget | null) => {
      if (!target) return
      const allGames = makeLibrary()
      const resolved = resolveLibraryGameForSettings(allGames, target)
      if (!resolved) return
      const isHidden =
        !showHidden &&
        hiddenGames.list.some(
          (h: HiddenGame) =>
            String(h?.appName) === String(resolved.game.app_name)
        )
      transientInlineGameRef.current = !resolved.fromLibrary || isHidden
      setOpenedFromDownloads(Boolean(target.fromDownloads))
      ;(window as any).heroicKeepInlineSettingsOpen = true
      setSelectedInlineGame(resolved.game)
      setShowInlineSettings(true)
    }

    openTarget(consumePendingInlineSettingsTarget())

    const handleOpenEvent = (e: Event) => {
      const customEvent = e as CustomEvent<OpenGameInlineSettingsTarget>
      openTarget(consumePendingInlineSettingsTarget() || customEvent.detail)
    }
    window.addEventListener(OPEN_GAME_INLINE_SETTINGS_EVENT, handleOpenEvent)
    return () =>
      window.removeEventListener(
        OPEN_GAME_INLINE_SETTINGS_EVENT,
        handleOpenEvent
      )
  }, [makeLibrary, showHidden, hiddenGames])

  useEffect(() => {
    const all = makeLibrary()
    if (all.length > 0) {
      syncNewGamesTracker(all)
    }

    if (
      epic.library.length ||
      gog.library.length ||
      amazon.library.length ||
      zoom.library.length ||
      steam.library.length ||
      sideloadedLibrary.length
    ) {
      syncAutoStoreAssignments(
        epic.library,
        gog.library,
        amazon.library,
        zoom.library,
        steam.library,
        sideloadedLibrary
      )
    }

    if (customCategories && customCategories.removeCategory) {
      const autoInjected = [
        'Epic Games',
        'GOG',
        'Amazon Games',
        'Zoom Platform'
      ]
      autoInjected.forEach((cat) => {
        if (customCategories.listCategories().includes(cat)) {
          customCategories.removeCategory(cat)
        }
      })
    }
  }, [
    epic.library,
    gog.library,
    amazon.library,
    zoom.library,
    steam.library,
    sideloadedLibrary,
    customCategories
  ])

  useEffect(() => {
    void syncPiratasStoreAssignments()
    let unsub: (() => void) | undefined
    if (window.api?.onExternalGamesAssignPiratas) {
      unsub = window.api.onExternalGamesAssignPiratas((_e, data) => {
        if (data?.appName) {
          assignGameToPiratasStore(data.appName)
        }
      })
    }
    return () => {
      unsub?.()
    }
  }, [])

  const { gamesForAlphabetFilter, fullGamesForAlphabetFilter } = useMemo(() => {
    const isSearching = Boolean(filterText && filterText.trim().length > 0)
    let library: Array<GameInfo> = makeLibrary()

    if (isSearching) {
      // Quando há busca ativa, pesquisa em TODA a biblioteca mestre (todas as lojas e plataformas),
      // independente de qualquer filtro de loja, categoria, instalados, plataforma ou letra ativa.
      const allMasterGames = makeLibrary()
      const hiddenGamesAppNames = new Set(
        hiddenGames.list.map((hidden: HiddenGame) => String(hidden?.appName))
      )
      const candidateGames = allMasterGames.filter((game) => {
        if (!game) return false
        if (game.install?.is_dlc) return false
        if (!showHidden && hiddenGamesAppNames.has(String(game.app_name)))
          return false
        return true
      })

      const searchableLibrary: SearchableGame[] = candidateGames.map((game) => {
        const title = game.overrides?.title || game.title
        return {
          original: game,
          title,
          normalizedTitle: normalizeTitle(title)
        }
      })

      const options = {
        minMatchCharLength: 1,
        threshold: 0.4,
        useExtendedSearch: true,
        keys: ['title', 'normalizedTitle']
      }
      const fuse = new Fuse(searchableLibrary, options)
      const fuzzySearch: GameInfo[] = fuse
        .search(filterText)
        .map((result: { item: { original: GameInfo } }) => result.item.original)

      return {
        gamesForAlphabetFilter: fuzzySearch,
        fullGamesForAlphabetFilter: fuzzySearch
      }
    }

    if (showFavouritesLibrary) {
      library = library.filter((game) =>
        favouritesIds.includes(`${game.app_name}_${game.runner}`)
      )
    } else {
      library = library.filter((game) => !game.install.is_dlc)

      if (currentCustomCategories && currentCustomCategories.length > 0) {
        const gamesInSelectedCategories = new Set<string>()

        currentCustomCategories.forEach((category) => {
          if (category === 'preset_uncategorized') {
            const categorizedGames = Array.from(
              new Set(Object.values(customCategories.list).flat())
            )

            library.forEach((game) => {
              if (
                !categorizedGames.includes(`${game.app_name}_${game.runner}`)
              ) {
                gamesInSelectedCategories.add(`${game.app_name}_${game.runner}`)
              }
            })
          } else {
            const gamesInCustomCategory = customCategories.list[category]

            if (gamesInCustomCategory) {
              gamesInCustomCategory.forEach((game) => {
                gamesInSelectedCategories.add(game)
              })
            }
          }
        })

        library = library.filter((game) => {
          const mainKey = `${game.app_name}_${game.runner}`
          const legKey = `${game.app_name}_legendary`
          const epicKey = `${game.app_name}_epic`
          const nileKey = `${game.app_name}_nile`
          const amzKey = `${game.app_name}_amazon`
          const gogKey = `${game.app_name}_gog`
          const steamKey = `${game.app_name}_steam`
          const zoomKey = `${game.app_name}_zoom`

          return (
            gamesInSelectedCategories.has(mainKey) ||
            gamesInSelectedCategories.has(legKey) ||
            gamesInSelectedCategories.has(epicKey) ||
            gamesInSelectedCategories.has(nileKey) ||
            gamesInSelectedCategories.has(amzKey) ||
            gamesInSelectedCategories.has(gogKey) ||
            gamesInSelectedCategories.has(steamKey) ||
            gamesInSelectedCategories.has(zoomKey) ||
            gamesInSelectedCategories.has(game.app_name)
          )
        })
      }

      if (showSupportOfflineOnly) {
        library = library.filter((game) => game.canRunOffline)
      }

      if (showThirdPartyManagedOnly) {
        library = library.filter((game) => !!game.thirdPartyManagedApp)
      }

      if (!showNonAvailable) {
        const nonAvailbleGames = storage.getItem('nonAvailableGames') || '[]'
        const nonAvailbleGamesArray = JSON.parse(nonAvailbleGames) as string[]
        library = library.filter(
          (game) => !nonAvailbleGamesArray.includes(game.app_name)
        )
      }

      if (showInstalledOnly) {
        library = library.filter((game) =>
          game.accountProvider
            ? Boolean(game.is_installed && game.install?.executable)
            : Boolean(game.is_installed)
        )
      }

      if (selectedDrives.length > 0) {
        const activeDriveSet = new Set(
          selectedDrives.map((d) => d.toUpperCase())
        )
        library = library.filter((game) => {
          const drive = extractGameDriveLetter(game)
          return Boolean(drive && activeDriveSet.has(drive.toUpperCase()))
        })
      }
    }

    try {
      const filteredLibrary = filterByPlatform(library)
      library = filteredLibrary
    } catch (error) {
      console.log(error)
    }

    const rawLibrary = [...library]

    const hiddenGamesAppNames = new Set(
      hiddenGames.list.map((hidden: HiddenGame) => String(hidden?.appName))
    )

    if (!showHidden) {
      library = library.filter(
        (game) => !hiddenGamesAppNames.has(String(game?.app_name))
      )
    }

    if (!showPlaytestsAndDemos) {
      library = library.filter((game) => !isPlaytestOrDemo(game))
    }

    const isSearchingNow = Boolean(filterText && filterText.trim().length > 0)
    if (!isSearchingNow) {
      const matchesStoreScope = (game: GameInfo) => {
        if (!activeStoreFilter) return true
        const explicitlyAssignedStore = (
          assignments[game.app_name] || ''
        ).toLowerCase()
        const activeFilterLower = activeStoreFilter.toLowerCase()
        const runnerLower = (game.runner || '').toLowerCase()

        if (game.accountProvider) {
          return (
            explicitlyAssignedStore === activeFilterLower ||
            game.accountProvider === activeFilterLower
          )
        }
        if (explicitlyAssignedStore) {
          if (explicitlyAssignedStore === activeFilterLower) return true
          if (
            (activeFilterLower === 'epic' ||
              activeFilterLower === 'legendary') &&
            (explicitlyAssignedStore === 'epic' ||
              explicitlyAssignedStore === 'legendary' ||
              explicitlyAssignedStore === 'epic games')
          )
            return true
          if (
            (activeFilterLower === 'amazon' || activeFilterLower === 'nile') &&
            (explicitlyAssignedStore === 'amazon' ||
              explicitlyAssignedStore === 'nile' ||
              explicitlyAssignedStore === 'amazon games')
          )
            return true
          if (activeFilterLower === 'gog' && explicitlyAssignedStore === 'gog')
            return true
          if (
            activeFilterLower === 'steam' &&
            explicitlyAssignedStore === 'steam'
          )
            return true
          if (
            activeFilterLower === 'zoom' &&
            explicitlyAssignedStore === 'zoom'
          )
            return true
          if (
            (activeFilterLower === 'sideloaded' ||
              activeFilterLower === 'sideload') &&
            (explicitlyAssignedStore === 'sideload' ||
              explicitlyAssignedStore === 'sideloaded')
          )
            return true
        }
        if (
          (activeFilterLower === 'epic' || activeFilterLower === 'legendary') &&
          (runnerLower === 'legendary' || runnerLower === 'epic')
        )
          return true
        if (activeFilterLower === 'gog' && runnerLower === 'gog') return true
        if (
          (activeFilterLower === 'amazon' || activeFilterLower === 'nile') &&
          (runnerLower === 'nile' || runnerLower === 'amazon')
        )
          return true
        if (activeFilterLower === 'steam' && runnerLower === 'steam')
          return true
        if (activeFilterLower === 'zoom' && runnerLower === 'zoom') return true
        if (
          (activeFilterLower === 'sideloaded' ||
            activeFilterLower === 'sideload') &&
          (runnerLower === 'sideload' || runnerLower === 'sideloaded')
        )
          return true
        return false
      }

      if (showUpdatesOnly) {
        const isUpdatableGame = (game: GameInfo) =>
          Boolean(game.is_installed) &&
          (game.runner !== 'sideload' || Boolean(game.install?.executable)) &&
          gameUpdates.includes(game.app_name)
        const hasUpdatableInScope =
          gameUpdates.length > 0 &&
          library.some(
            (game) => isUpdatableGame(game) && matchesStoreScope(game)
          )
        if (hasUpdatableInScope) {
          library = library.filter((game) => isUpdatableGame(game))
        }
      }

      if (showNewlyAddedOnly) {
        const hasNewlyAddedInScope = library.some(
          (game) =>
            isGameRecentlyAdded(game.app_name, game.runner, newGamesMap) &&
            matchesStoreScope(game)
        )
        if (hasNewlyAddedInScope) {
          library = library.filter((game) =>
            isGameRecentlyAdded(game.app_name, game.runner, newGamesMap)
          )
        }
      }
    }

    return {
      gamesForAlphabetFilter: library,
      fullGamesForAlphabetFilter: rawLibrary
    }
  }, [
    filterText,
    showHidden,
    hiddenGames,
    showFavouritesLibrary,
    favouritesIds,
    currentCustomCategories,
    customCategories,
    showInstalledOnly,
    showNonAvailable,
    showSupportOfflineOnly,
    showThirdPartyManagedOnly,
    showUpdatesOnly,
    showNewlyAddedOnly,
    newGamesMap,
    gameUpdates,
    filterByPlatform,
    makeLibrary,
    showPlaytestsAndDemos,
    activeStoreFilter,
    assignments,
    selectedDrives
  ])

  const availableDrives = useMemo(() => {
    const driveLabelMap = new Map<string, string>()
    for (const d of storageDrives) {
      if (d?.letter) {
        driveLabelMap.set(
          d.letter.toUpperCase(),
          (d.label || '').trim() || 'Disco Local'
        )
      }
    }

    const driveCounts = new Map<string, number>()
    for (const game of makeLibrary()) {
      const letter = extractGameDriveLetter(game)
      if (!letter) continue
      const key = letter.toUpperCase()
      driveCounts.set(key, (driveCounts.get(key) || 0) + 1)
    }

    // Inclui todos os HDs com jogos + qualquer HD que esteja selecionado no filtro
    const letters = new Set<string>([
      ...driveCounts.keys(),
      ...selectedDrives.map((d) => d.toUpperCase())
    ])

    return Array.from(letters)
      .sort((a, b) => a.localeCompare(b))
      .map((letter) => ({
        letter,
        label: driveLabelMap.get(letter) || 'Disco Local',
        count: driveCounts.get(letter) || 0
      }))
  }, [storageDrives, makeLibrary, selectedDrives])

  useEffect(() => {
    if (!showUpdatesOnly && !showNewlyAddedOnly) return

    const matchesStoreScope = (game: GameInfo) => {
      if (!activeStoreFilter) return true
      const explicitlyAssignedStore = (
        assignments[game.app_name] || ''
      ).toLowerCase()
      const activeFilterLower = activeStoreFilter.toLowerCase()
      const runnerLower = (game.runner || '').toLowerCase()

      if (game.accountProvider) {
        return (
          explicitlyAssignedStore === activeFilterLower ||
          game.accountProvider === activeFilterLower
        )
      }
      if (explicitlyAssignedStore) {
        if (explicitlyAssignedStore === activeFilterLower) return true
        if (
          (activeFilterLower === 'epic' || activeFilterLower === 'legendary') &&
          (explicitlyAssignedStore === 'epic' ||
            explicitlyAssignedStore === 'legendary' ||
            explicitlyAssignedStore === 'epic games')
        )
          return true
        if (
          (activeFilterLower === 'amazon' || activeFilterLower === 'nile') &&
          (explicitlyAssignedStore === 'amazon' ||
            explicitlyAssignedStore === 'nile' ||
            explicitlyAssignedStore === 'amazon games')
        )
          return true
        if (activeFilterLower === 'gog' && explicitlyAssignedStore === 'gog')
          return true
        if (
          activeFilterLower === 'steam' &&
          explicitlyAssignedStore === 'steam'
        )
          return true
        if (activeFilterLower === 'zoom' && explicitlyAssignedStore === 'zoom')
          return true
        if (
          (activeFilterLower === 'sideloaded' ||
            activeFilterLower === 'sideload') &&
          (explicitlyAssignedStore === 'sideload' ||
            explicitlyAssignedStore === 'sideloaded')
        )
          return true
      }
      if (
        (activeFilterLower === 'epic' || activeFilterLower === 'legendary') &&
        (runnerLower === 'legendary' || runnerLower === 'epic')
      )
        return true
      if (activeFilterLower === 'gog' && runnerLower === 'gog') return true
      if (
        (activeFilterLower === 'amazon' || activeFilterLower === 'nile') &&
        (runnerLower === 'nile' || runnerLower === 'amazon')
      )
        return true
      if (activeFilterLower === 'steam' && runnerLower === 'steam') return true
      if (activeFilterLower === 'zoom' && runnerLower === 'zoom') return true
      if (
        (activeFilterLower === 'sideloaded' ||
          activeFilterLower === 'sideload') &&
        (runnerLower === 'sideload' || runnerLower === 'sideloaded')
      )
        return true
      return false
    }

    if (showUpdatesOnly) {
      const hasUpdatableInScope =
        gameUpdates.length > 0 &&
        fullGamesForAlphabetFilter.some(
          (game) =>
            Boolean(game.is_installed) &&
            (game.runner !== 'sideload' || Boolean(game.install?.executable)) &&
            gameUpdates.includes(game.app_name) &&
            matchesStoreScope(game)
        )
      if (!hasUpdatableInScope) {
        saveStoreFilterSettings(activeStoreFilterRef.current, {
          showUpdatesOnly: false
        })
        clearUpdatesOnlyFromAllStoreFilters()
        setShowUpdatesOnly(false)
      }
    }

    if (showNewlyAddedOnly) {
      const hasNewlyAddedInScope = fullGamesForAlphabetFilter.some(
        (game) =>
          isGameRecentlyAdded(game.app_name, game.runner, newGamesMap) &&
          matchesStoreScope(game)
      )
      if (!hasNewlyAddedInScope) {
        setShowNewlyAddedOnly(false)
      }
    }
  }, [
    showUpdatesOnly,
    showNewlyAddedOnly,
    gameUpdates,
    fullGamesForAlphabetFilter,
    activeStoreFilter,
    assignments,
    newGamesMap
  ])

  const libraryToShow = useMemo(() => {
    const isSearching = Boolean(filterText && filterText.trim().length > 0)
    if (isSearching) {
      return gamesForAlphabetFilter
    }

    let library = [...gamesForAlphabetFilter]
    const hiddenAppNamesSet = new Set(
      hiddenGames.list.map((h: HiddenGame) => String(h?.appName))
    )

    if (alphabetFilterLetter) {
      library = library.filter((game) => {
        const title = game.overrides?.title || game.title
        if (!title) return false

        const processedTitle = title.replace(/^the\s/i, '')
        const firstCharMatch = processedTitle.match(/[a-zA-Z0-9]/)
        if (!firstCharMatch) return false
        const firstChar = firstCharMatch[0].toUpperCase()

        if (alphabetFilterLetter === '#') {
          return /[0-9]/.test(firstChar)
        } else {
          return firstChar === alphabetFilterLetter
        }
      })
    }

    // ====================================================================
    // O FILTRO INDEPENDENTE QUE DEIXA O HEROIC EM PAZ
    // ====================================================================
    if (showDuplicatesOnly) {
      const allGames = makeLibrary()
      const duplicateIds = getDuplicateGameIds(allGames)
      const duplicateGames = allGames.filter((game) => {
        if (!game || game.install?.is_dlc) return false
        if (!showHidden && hiddenAppNamesSet.has(String(game.app_name)))
          return false
        const runner = game.runner || 'sideload'
        const gameId = `${game.app_name}_${runner}`
        return duplicateIds.has(gameId) || duplicateIds.has(game.app_name)
      })
      return duplicateGames.sort((a, b) => {
        const titleA = normalizeTitleForDuplicateCheck(
          a.overrides?.title || a.title || ''
        )
        const titleB = normalizeTitleForDuplicateCheck(
          b.overrides?.title || b.title || ''
        )
        return titleA.localeCompare(titleB)
      })
    } else if (showUnclassifiedOnly) {
      const safeCategoriesList =
        customCategories && customCategories.list ? customCategories.list : {}
      const categorizedGames = new Set(Object.values(safeCategoriesList).flat())

      library = library.filter((game) => {
        if (!game || game.install?.is_dlc) return false
        const explicitlyAssignedStore = assignments[game.app_name]
        const runner = game.runner || 'sideload'
        const gameId = `${game.app_name}_${runner}`

        const hasCategory =
          categorizedGames.has(gameId) ||
          categorizedGames.has(game.app_name) ||
          categorizedGames.has(`${game.app_name}_sideload`)
        const hasAssignment = !!explicitlyAssignedStore

        return !hasCategory && !hasAssignment
      })
    } else if (activeStoreFilter) {
      library = library.filter((game) => {
        const explicitlyAssignedStore = (
          assignments[game.app_name] || ''
        ).toLowerCase()
        const activeFilterLower = activeStoreFilter.toLowerCase()
        const runnerLower = (game.runner || '').toLowerCase()

        if (game.accountProvider) {
          return (
            explicitlyAssignedStore === activeFilterLower ||
            game.accountProvider === activeFilterLower
          )
        }

        if (explicitlyAssignedStore) {
          if (explicitlyAssignedStore === activeFilterLower) return true
          if (
            (activeFilterLower === 'epic' ||
              activeFilterLower === 'legendary') &&
            (explicitlyAssignedStore === 'epic' ||
              explicitlyAssignedStore === 'legendary' ||
              explicitlyAssignedStore === 'epic games')
          )
            return true
          if (
            (activeFilterLower === 'amazon' || activeFilterLower === 'nile') &&
            (explicitlyAssignedStore === 'amazon' ||
              explicitlyAssignedStore === 'nile' ||
              explicitlyAssignedStore === 'amazon games')
          )
            return true
          if (activeFilterLower === 'gog' && explicitlyAssignedStore === 'gog')
            return true
          if (
            activeFilterLower === 'steam' &&
            explicitlyAssignedStore === 'steam'
          )
            return true
          if (
            activeFilterLower === 'zoom' &&
            explicitlyAssignedStore === 'zoom'
          )
            return true
          if (
            (activeFilterLower === 'sideloaded' ||
              activeFilterLower === 'sideload') &&
            (explicitlyAssignedStore === 'sideload' ||
              explicitlyAssignedStore === 'sideloaded')
          )
            return true
        }

        if (
          (activeFilterLower === 'epic' || activeFilterLower === 'legendary') &&
          (runnerLower === 'legendary' || runnerLower === 'epic')
        )
          return true
        if (activeFilterLower === 'gog' && runnerLower === 'gog') return true
        if (
          (activeFilterLower === 'amazon' || activeFilterLower === 'nile') &&
          (runnerLower === 'nile' || runnerLower === 'amazon')
        )
          return true
        if (activeFilterLower === 'steam' && runnerLower === 'steam')
          return true
        if (activeFilterLower === 'zoom' && runnerLower === 'zoom') return true
        if (
          (activeFilterLower === 'sideloaded' ||
            activeFilterLower === 'sideload') &&
          (runnerLower === 'sideload' || runnerLower === 'sideloaded')
        )
          return true

        return false
      })
    }

    library = library.sort((a, b) => {
      const gameA = a.title.toUpperCase().replace('THE ', '')
      const gameB = b.title.toUpperCase().replace('THE ', '')
      return sortDescending
        ? -gameA.localeCompare(gameB)
        : gameA.localeCompare(gameB)
    })

    let workingLibrary = [...library]

    // Se classificar por adicionados recentemente estiver ativo, separar os novos jogos no topo
    let newGamesPart: GameInfo[] = []
    if (sortByNewlyAdded) {
      const { newGames, otherGames } = getNewestGamesPrioritized(
        workingLibrary,
        newGamesMap
      )
      newGamesPart = newGames
      workingLibrary = otherGames
    }

    let processedPart = [...workingLibrary]

    if (sortByMostPlayed) {
      processedPart = sortGamesByPlaytime(processedPart)
    } else if (sortByRecent) {
      const recentGames = configStore.get('games.recent', [])
      const recentAppNames = recentGames.map((rg: any) => rg.appName)
      const recentPart: GameInfo[] = []
      const remainingPart = [...processedPart]

      for (const appName of recentAppNames) {
        if (recentPart.length >= 12) break
        const idx = remainingPart.findIndex((g) => g.app_name === appName)
        if (idx !== -1) {
          recentPart.push(remainingPart[idx])
          remainingPart.splice(idx, 1)
        }
      }
      processedPart = [...recentPart, ...remainingPart]
    } else {
      const isGameInstalled = (game: GameInfo) =>
        Boolean(
          game?.accountProvider
            ? game?.is_installed && game?.install?.executable
            : game?.is_installed
        )

      const installed = processedPart.filter(isGameInstalled)
      const notInstalled = processedPart.filter(
        (game) => !isGameInstalled(game) && !installing.includes(game?.app_name)
      )
      const installingGames = processedPart.filter(
        (g) => !isGameInstalled(g) && installing.includes(g.app_name)
      )

      processedPart = sortInstalled
        ? [...installed, ...installingGames, ...notInstalled]
        : processedPart
    }

    return [...newGamesPart, ...processedPart]
  }, [
    gamesForAlphabetFilter,
    alphabetFilterLetter,
    sortDescending,
    sortInstalled,
    sortByRecent,
    sortByMostPlayed,
    sortByNewlyAdded,
    newGamesMap,
    installing,
    activeStoreFilter,
    assignments,
    customCategories,
    showUnclassifiedOnly,
    showDuplicatesOnly,
    duplicatesVersion,
    makeLibrary,
    epic,
    gog,
    amazon,
    zoom,
    steam,
    sideloadedLibrary
  ])

  const fullLibraryToShow = useMemo(() => {
    const isSearching = Boolean(filterText && filterText.trim().length > 0)
    if (isSearching) {
      return fullGamesForAlphabetFilter
    }

    let library = [...fullGamesForAlphabetFilter]

    if (alphabetFilterLetter) {
      library = library.filter((game) => {
        const title = game.overrides?.title || game.title
        if (!title) return false

        const processedTitle = title.replace(/^the\s/i, '')
        const firstCharMatch = processedTitle.match(/[a-zA-Z0-9]/)
        if (!firstCharMatch) return false
        const firstChar = firstCharMatch[0].toUpperCase()

        if (alphabetFilterLetter === '#') {
          return /[0-9]/.test(firstChar)
        } else {
          return firstChar === alphabetFilterLetter
        }
      })
    }

    return library
  }, [fullGamesForAlphabetFilter, alphabetFilterLetter, filterText])

  useEffect(() => {
    let rafId: number | null = null
    let resizeTimer: NodeJS.Timeout | null = null
    let lastHeaderHeight = -1

    const updateHeaderHeight = () => {
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        const header = document.querySelector('.Header')
        if (!header) return
        const headerHeight = Math.round(header.getBoundingClientRect().height)
        if (headerHeight > 0 && headerHeight !== lastHeaderHeight) {
          lastHeaderHeight = headerHeight
          document.documentElement.style.setProperty(
            '--header-height',
            `${headerHeight}px`
          )
          const libraryHeader =
            document.querySelector<HTMLDivElement>('.libraryHeader')
          if (libraryHeader) {
            libraryHeader.style.setProperty(
              '--header-height',
              `${headerHeight}px`
            )
          }
        }
      })
    }

    const setHeaderHightCSS = () => {
      if (resizeTimer) clearTimeout(resizeTimer)
      resizeTimer = setTimeout(updateHeaderHeight, 50)
    }

    updateHeaderHeight()
    window.addEventListener('resize', setHeaderHightCSS, { passive: true })

    return () => {
      if (resizeTimer) clearTimeout(resizeTimer)
      if (rafId) cancelAnimationFrame(rafId)
      window.removeEventListener('resize', setHeaderHightCSS)
    }
  }, [])

  if (!epic && !gog && !amazon && !zoom && !steam) {
    return (
      <ErrorComponent
        message={t(
          'generic.error.component',
          'No Games found - Try to logout and login again or one of the options bellow'
        )}
      />
    )
  }

  return (
    <LibraryContext.Provider
      value={{
        storesFilters,
        platformsFilters,
        layout,
        showHidden,
        showFavourites: showFavouritesLibrary,
        showInstalledOnly,
        showNonAvailable,
        filterText,
        setStoresFilters,
        handleLayout: handleLayout,
        setPlatformsFilters,
        handleSearch: setFilterText,
        setShowHidden: handleShowHidden,
        setShowFavourites: handleShowFavourites,
        setShowInstalledOnly: handleShowInstalledOnly,
        setShowNonAvailable: handleShowNonAvailable,
        setSortDescending: handleSortDescending,
        setSortInstalled: handleSortInstalled,
        showSupportOfflineOnly,
        setShowSupportOfflineOnly: handleShowSupportOfflineOnly,
        showThirdPartyManagedOnly,
        setShowThirdPartyManagedOnly: handleShowThirdPartyOnly,
        showUpdatesOnly,
        setShowUpdatesOnly: handleShowUpdatesOnly,
        sortDescending,
        sortInstalled,
        sortByRecent,
        setSortByRecent: handleSortByRecent,
        sortByMostPlayed,
        setSortByMostPlayed: handleSortByMostPlayed,
        sortByNewlyAdded,
        setSortByNewlyAdded: handleSortByNewlyAdded,
        showNewlyAddedOnly,
        setShowNewlyAddedOnly,
        handleAddGameButtonClick: () =>
          openInstallGameModal({
            appName: '',
            runner: 'sideload',
            gameInfo: null
          }),
        setShowCategories,
        showAlphabetFilter: showAlphabetFilter,
        onToggleAlphabetFilter: handleToggleAlphabetFilter,
        gamesForAlphabetFilter,
        alphabetFilterLetter,
        setAlphabetFilterLetter: handleSetAlphabetFilterLetter,
        showUnclassifiedOnly,
        showPlaytestsAndDemos,
        setShowPlaytestsAndDemos: handleSetShowPlaytestsAndDemos,
        selectedDrives,
        setSelectedDrives: handleSetSelectedDrives,
        availableDrives
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          height: 'calc(100vh - 32px)'
        }}
      >
        <Header />
        <LibraryTour />
        <LibraryHeader list={libraryToShow} fullList={fullLibraryToShow} />

        <div
          className="listing"
          data-sn-section="main-games-grid"
          style={{
            display: 'flex',
            flexDirection: 'row',
            flex: 1,
            minHeight: 0,
            paddingTop: '0px',
            position: 'relative',
            zIndex: 1
          }}
        >
          {selectedInlineGame && (
            <HeroPanel
              game={selectedInlineGame}
              fromDownloads={openedFromDownloads}
              onClose={() => {
                transientInlineGameRef.current = false
                setOpenedFromDownloads(false)
                setSelectedInlineGame(null)
              }}
              onSettingsClick={() => setShowInlineSettings(true)}
            />
          )}

          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
              minWidth: 0
            }}
          >
            {showInlineSettings && selectedInlineGame && (
              <InlineGameSettings
                game={selectedInlineGame}
                onClose={() => {
                  setShowInlineSettings(false)
                  if (transientInlineGameRef.current) {
                    transientInlineGameRef.current = false
                    setOpenedFromDownloads(false)
                    setSelectedInlineGame(null)
                  }
                }}
              />
            )}

            <div
              style={{
                display:
                  showInlineSettings && selectedInlineGame ? 'none' : 'flex',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0
              }}
            >
              <div style={{ flexShrink: 0 }}>
                {!filterText && !isMassEditActive && showRecentGames && (
                  <RecentlyPlayed
                    handleModal={handleModal}
                    onlyInstalled={libraryTopSection.endsWith('installed')}
                    showHidden={showHidden}
                  />
                )}

                {!filterText &&
                  !isMassEditActive &&
                  showFavourites &&
                  !showFavouritesLibrary && (
                    <>
                      <div
                        className="library-section-header"
                        data-tour="library-header"
                      >
                        <h3 className="libraryHeader">
                          {t('favourites', 'Favourites')}
                        </h3>
                      </div>
                      <GamesList
                        library={favourites}
                        handleGameCardClick={handleModal}
                        isFavourite
                        isFirstLane
                      />
                    </>
                  )}
              </div>

              <div
                id="games-scroll-area"
                data-sn-section="main-games-grid"
                style={{
                  flex: 1,
                  overflowY: 'auto',
                  overflowX: 'hidden',
                  minHeight: 0,
                  paddingBottom: '30px',
                  paddingRight: '8px',
                  marginTop: '0px',
                  paddingTop: '2px'
                }}
              >
                <span id="top" />
                {refreshing && !refreshingInTheBackground && (
                  <UpdateComponent />
                )}
                {libraryToShow.length === 0 && <EmptyLibraryMessage />}
                {libraryToShow.length > 0 &&
                  (!refreshing || refreshingInTheBackground) && (
                    <GamesList
                      library={libraryToShow}
                      layout={layout}
                      handleGameCardClick={handleModal}
                    />
                  )}
              </div>
            </div>
          </div>
        </div>
      </div>

      <button
        id="goToBottomBtn"
        onClick={goToBottom}
        ref={goToBottomElement}
        tabIndex={0}
        data-sn-focusable="true"
        style={{ zIndex: 9999 }}
      >
        <ArrowDropDown id="goToBottomArrow" className="material-icons" />
      </button>

      <button
        id="backToTopBtn"
        onClick={backToTop}
        ref={backToTopElement}
        tabIndex={0}
        data-sn-focusable="true"
        style={{ zIndex: 9999 }}
      >
        <ArrowDropUp id="backToTopArrow" className="material-icons" />
      </button>

      {layout === 'grid' && (
        <div
          id="zoom-controls-container"
          style={{
            position: 'fixed',
            bottom: '-3px',
            right: '50px',
            height: '38px',
            padding: '0 12px',
            zIndex: 9998,
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
            userSelect: 'none'
          }}
        >
          <button
            id="zoom-minus-btn"
            onClick={() => {
              const steps = [160, 180, 210, 240, 280, 340, 360]
              let idx = steps.indexOf(cardZoom)
              if (idx === -1) {
                const smallerSteps = steps.filter((s) => s < cardZoom)
                idx =
                  smallerSteps.length > 0
                    ? steps.indexOf(smallerSteps[smallerSteps.length - 1])
                    : 0
              } else {
                idx = Math.max(0, idx - 1)
              }
              const newVal = steps[idx]
              setCardZoom(newVal)
              storage.setItem('heroic_card_zoom', newVal.toString())
              setTimeout(
                () => document.getElementById('zoom-minus-btn')?.focus(),
                10
              )
            }}
            tabIndex={0}
            data-sn-focusable="true"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'rgba(255, 255, 255, 0.7)',
              cursor: 'pointer',
              width: '24px',
              height: '24px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '50%',
              transition: 'all 0.2s ease',
              padding: 0
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.background = 'rgba(0, 255, 255, 0.1)'
              e.currentTarget.style.color = '#00ffff'
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.background = 'transparent'
              e.currentTarget.style.color = 'rgba(255, 255, 255, 0.7)'
            }}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              width="12"
              height="12"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>

          <span
            style={{
              fontSize: '12px',
              fontWeight: '600',
              minWidth: '42px',
              textAlign: 'center',
              color: 'rgba(255, 255, 255, 0.9)',
              fontFamily: 'inherit'
            }}
          >
            {cardZoom}px
          </span>

          <button
            id="zoom-plus-btn"
            onClick={() => {
              const steps = [160, 180, 210, 240, 280, 340, 360]
              let idx = steps.indexOf(cardZoom)
              if (idx === -1) {
                const largerSteps = steps.filter((s) => s > cardZoom)
                idx =
                  largerSteps.length > 0
                    ? steps.indexOf(largerSteps[0])
                    : steps.length - 1
              } else {
                idx = Math.min(steps.length - 1, idx + 1)
              }
              const newVal = steps[idx]
              setCardZoom(newVal)
              storage.setItem('heroic_card_zoom', newVal.toString())
              setTimeout(
                () => document.getElementById('zoom-plus-btn')?.focus(),
                10
              )
            }}
            tabIndex={0}
            data-sn-focusable="true"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'rgba(255, 255, 255, 0.7)',
              cursor: 'pointer',
              width: '24px',
              height: '24px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '50%',
              transition: 'all 0.2s ease',
              padding: 0
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.background = 'rgba(0, 255, 255, 0.1)'
              e.currentTarget.style.color = '#00ffff'
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.background = 'transparent'
              e.currentTarget.style.color = 'rgba(255, 255, 255, 0.7)'
            }}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              width="12"
              height="12"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>

          <div
            style={{
              height: '14px',
              width: '1px',
              background: 'rgba(255, 255, 255, 0.15)'
            }}
          />

          <div
            style={{ display: 'flex', alignItems: 'center', color: '#00ffff' }}
            title="Tamanho das Capas"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              width="15"
              height="15"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
          </div>

          <style>{`
             .gameList {
              grid-template-columns: repeat(auto-fill, minmax(${cardZoom}px, 1fr)) !important;
              gap: 20px !important; 
              padding: 15px 20px 20px 20px !important;
            }
            .gameCard {
              scroll-margin-top: 150px !important;
              scroll-margin-bottom: 50px !important;
            }
            .gameCard:focus-within {
              z-index: 100 !important;
            }
            
            /* Indicador de foco brutal para Dropdowns, Inputs e Checkboxes (excluindo a barra de pesquisa) */
            select:focus, [role="combobox"]:focus, input:focus:not(.searchBarInput), [role="checkbox"]:focus {
              outline: 3px solid #4CAF50 !important;
              outline-offset: 2px !important;
              box-shadow: 0 0 10px rgba(76, 175, 80, 0.8) !important;
              border-radius: 4px !important;
              transition: all 0.2s ease-in-out !important;
            }
          `}</style>
        </div>
      )}

      {showCategories && <CategoriesManager />}

      <div
        id="backup-status-container"
        className="footer-cloud-backup"
        onClick={handleCloudIconClick}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        title={cloudTitle}
        style={{
          position: 'fixed',
          bottom: '-3px',
          left: 'calc(var(--sidebar-width, 60px) + 15px)',
          height: '38px',
          zIndex: 9998,
          display: 'flex',
          alignItems: 'center',
          userSelect: 'none',
          cursor: isUploading ? 'default' : 'pointer'
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '38px',
            height: '38px',
            borderRadius: '50%',
            flexShrink: 0,
            transition: 'background 0.3s ease',
            background: 'transparent'
          }}
        >
          <FontAwesomeIcon
            icon={isUploading ? faSpinner : faCloud}
            spin={isUploading}
            style={{
              color: cloudColor,
              fontSize: '17px',
              transition: 'color 0.3s ease'
            }}
          />
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            maxWidth: isTextVisible ? '360px' : '0px',
            opacity: isTextVisible ? 1 : 0,
            marginLeft: isTextVisible ? '6px' : '0px',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            userSelect: 'none',
            pointerEvents: isTextVisible ? 'auto' : 'none',
            transition:
              'max-width 0.45s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.45s ease, margin-left 0.45s ease, transform 0.45s ease',
            transform: isTextVisible ? 'translateX(0)' : 'translateX(-6px)',
            fontSize: '12px'
          }}
        >
          {cloudNick ? (
            <>
              <span
                style={{
                  color: '#00e5ff',
                  fontWeight: 600,
                  letterSpacing: '0.2px'
                }}
              >
                {cloudNick}
              </span>
              {backupDateTimeStr && (
                <span
                  style={{
                    color: 'rgba(255, 255, 255, 0.4)',
                    fontSize: '11px'
                  }}
                >
                  ·
                </span>
              )}
            </>
          ) : null}
          {backupDateTimeStr ? (
            <span
              style={{
                color: 'rgba(255, 255, 255, 0.75)',
                fontSize: '11.5px',
                letterSpacing: '0.2px',
                fontWeight: 500
              }}
            >
              {backupDateTimeStr}
            </span>
          ) : (
            <span
              style={{
                fontSize: '12px',
                color: 'rgba(255, 255, 255, 0.8)',
                fontWeight: 500,
                letterSpacing: '0.2px'
              }}
            >
              {cloudLabel}
            </span>
          )}
        </div>
      </div>
    </LibraryContext.Provider>
  )
})
