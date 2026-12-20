import { externalTitleKey, externalTitleGroupKey } from 'common/externalTitle'
import { cleanGameSuggestions } from 'common/gameTitleDisplay'
import {
  groupGamesByTitle,
  getCanonicalGameTitle
} from 'common/externalGameGroups'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import PreferredGameCover from 'frontend/components/PreferredGameCover'
import { useGameStoreSources } from 'frontend/hooks/useGameStoreSources'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { sameExternalGameIdentity } from 'common/externalGameIdentity'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faSearch,
  faDownload,
  faPuzzlePiece,
  faCheckCircle,
  faCheck,
  faBolt,
  faExchangeAlt,
  faPlay,
  faShieldAlt,
  faSyncAlt,
  faUsers,
  faGamepad,
  faLayerGroup,
  faTimes,
  faStar,
  faPlus,
  faFire,
  faLightbulb,
  faExternalLinkAlt,
  faSpinner,
  faHome,
  faChevronLeft,
  faChevronRight,
  faArrowRight,
  faFolderOpen,
  faFolder,
  faCog,
  faTrashAlt,
  faHardDrive,
  faBroom,
  faStore,
  faEye,
  faEyeSlash
} from '@fortawesome/free-solid-svg-icons'
import { faWindows, faYoutube } from '@fortawesome/free-brands-svg-icons'
import type {
  DownloadIntegrationAction,
  DownloadIntegrationsState,
  ExternalGameAction,
  ExternalInstallation,
  GhostDownloadSource,
  GhostSearchResult,
  LocalCandidateGame,
  PluginInfo,
  SourceSearchResponse,
  SourceSearchProgress,
  SpotlightGameItem,
  StoreShelfItem
} from 'common/types/plugins'
import {
  DEFAULT_HOME_SPOTLIGHT_GAMES,
  DEFAULT_STORE_HIGHLIGHT_SHELVES,
  isNonGameCard
} from 'common/defaultHomeContent'
import { isNewerGameRelease } from 'common/utils'
import { isConsolePlatform, platformLabel } from 'common/externalPlatform'
import {
  getDefaultDownloadStoreId,
  setDefaultDownloadStoreId,
  syncPiratasStoreAssignments
} from 'frontend/helpers/autoStoreAssignments'
import { openChooseDownloadModal } from 'frontend/state/ChooseDownloadModal'
import { useExternalGames } from './shared'
import fallbackImage from 'frontend/assets/heroic_card.jpg'
import ankerLogo from 'frontend/assets/ankergames-logo.png'
import steamripLogo from 'frontend/assets/steamrip-logo.png'
import RecompLogo from './Recomp/RecompLogo'
import onlineFixLogo from 'frontend/assets/onlinefix-logo.png'
import kryotoLogo from 'frontend/assets/kryoto-logo.png'
import astralGamesLogo from 'frontend/assets/astralgames-logo.png'
import zeiGamesLogo from 'frontend/assets/zeigames-logo.png'
import steamUndergroundLogo from 'frontend/assets/steamunderground-logo.png'
import './index.css'
import SearchStatus from './SearchStatus'
import GameDetailsPanel from './GameDetailsPanel'
import InstallDestination from './InstallDestination'
import { detailsVersion } from './gameDetailsMetadata'
import RecompPanel, { QueueBadge, SetupView } from './Recomp/RecompPanel'
import useAutoScrollOverflow from 'frontend/hooks/useAutoScrollOverflow'
import SpotlightArtwork, { spotlightDescription } from './SpotlightArtwork'
import type { RecompListItem, RecompState } from 'common/types/recomp'
import type { RecompAction } from './Recomp/RecompPanel'
import { recompLauncherUrl } from './Recomp/recompLinks'
import {
  CardExternalLink,
  gameSiteUrl
} from 'frontend/components/UI/CardLinkButtons'
import RecompDetails, {
  recompGameKey,
  recompMatchesTitle,
  recompSourceCard
} from './Recomp/RecompDetails'

export function normalizeAcronymTitle(title: string): string {
  return title
    .replace(/([a-zA-Z0-9])\.(?=[a-zA-Z0-9])/g, '$1')
    .replace(/\.([a-zA-Z0-9])/g, '$1')
    .replace(/([a-zA-Z0-9])\.(?=\s|$)/g, '$1')
}

export function cleanTitle(title: string): string {
  return externalTitleKey(title)
}

export {
  groupGamesByTitle,
  getCanonicalGameTitle
} from 'common/externalGameGroups'

export function getCardVersion(src: GhostSearchResult): string {
  if (src.version && !src.version.toLowerCase().startsWith('build')) {
    let clean = src.version.replace(/^vers[ãa]o\s*/i, '').trim()
    if (!clean.toLowerCase().startsWith('v')) clean = `v${clean}`
    return clean.replace(/^v\s*v/i, 'v')
  }
  const vMatch = src.title.match(/\bv?(\d+(?:\.\d+)+)\b/i)
  if (vMatch) {
    let clean = vMatch[0].trim()
    if (!clean.toLowerCase().startsWith('v')) clean = `v${clean}`
    return clean.replace(/^v\s*v/i, 'v')
  }
  const buildMatch =
    src.title.match(/build\s*[\d.]+/i) || src.version?.match(/build\s*[\d.]+/i)
  if (buildMatch) {
    return buildMatch[0]
  }
  return 'Versão não informada'
}

export function getCardBuildAndSize(src: GhostSearchResult): string {
  const parts: string[] = []
  const buildMatch =
    src.title.match(/build\s*[\d.]+/i) || src.version?.match(/build\s*[\d.]+/i)
  if (buildMatch) {
    parts.push(buildMatch[0])
  }
  if (src.size) {
    parts.push(`Download: ${src.size}`)
  }
  if (src.installedSize && src.installedSize !== src.size) {
    parts.push(`Instalado: ${src.installedSize}`)
  }
  return parts.join(' · ') || 'Versão mais recente'
}

export function getCardCracker(src: GhostSearchResult): string {
  if (src.cracker) return src.cracker
  const id = src.providerId.toLowerCase()
  if (id.includes('onlinefix') || id.includes('online-fix')) return 'Online-Fix'
  if (id.includes('steamrip')) return 'Clean Steam Files'
  if (id.includes('anker')) return 'OFME / RUNE'
  if (
    id.includes('gamebounty') ||
    id.includes('zeigames') ||
    id.includes('kryo') ||
    id.includes('astralgames') ||
    id.includes('steamunderground')
  )
    return 'Pré-instalado'
  return 'Comunitário'
}

const _POPULAR_FEED_CATEGORIES = [
  { label: 'Todos', query: '' },
  { label: '🔥 Mais Baixados', query: 'Marvel' },
  { label: '⚡ Updates Recentes', query: 'inZOI' },
  { label: '👥 Multiplayer Online', query: 'Baldur' },
  { label: '⚔️ RPG & Aventura', query: 'Elden Ring' },
  { label: '🥊 Luta & Ação', query: 'Tokon' },
  { label: '🚗 Corrida & Simulação', query: 'Forza' },
  { label: '🎮 Nintendo Switch', query: 'Mario' }
]

export const DEFAULT_RECENT_RELEASES: GhostSearchResult[] = [
  {
    id: 'dune-awakening',
    pageUrl: 'https://ankergames.net/game/dune-awakening',
    providerId: 'com.ghost.ankergames-source',
    providerName: 'AnkerGames',
    title: 'Dune: Awakening',
    version: 'v1.5.3.0',
    size: '35 GB',
    uploadDate: 'Setembro de 2026',
    releaseDate: '2025',
    coverUrl:
      'https://ankergames.net/uploads/poster/09-2026/dune-awakening-cover_raKjtI_1789715839.jpg',
    platform: 'windows',
    genre: 'Sobrevivência, Mundo Aberto',
    cracker: 'OFME / RUNE',
    uploader: 'AnkerGames',
    rating: '5.0/5',
    recommendPercent: '100%',
    developer: 'Funcom',
    publisher: 'Funcom',
    deckCompatibility: 'Compatível (Verificado)',
    controllerSupport: 'Suporte Completo',
    description:
      'Dune: Awakening é um épico jogo de sobrevivência em mundo aberto onde você mergulha no lendário universo de Arrakis como agente das Bene Gesserit.'
  },
  {
    id: 'final-fantasy-tactics',
    pageUrl: 'https://ankergames.net/game/final-fantasy-tactics',
    providerId: 'com.ghost.ankergames-source',
    providerName: 'AnkerGames',
    title: 'FINAL FANTASY TACTICS - The Ivalice Chronicles',
    version: 'Build 24304444',
    size: '9.2 GB',
    uploadDate: 'Setembro de 2026',
    releaseDate: '2026',
    coverUrl:
      'https://ankergames.net/uploads/poster/09-2026/cover-dXxZu0CPqm.jpg',
    platform: 'windows',
    genre: 'RPG Tático, Estratégia',
    cracker: 'RUNE',
    uploader: 'AnkerGames',
    rating: '5.0/5',
    recommendPercent: '99%',
    developer: 'Square Enix',
    publisher: 'Square Enix',
    deckCompatibility: 'Compatível (Verificado)',
    controllerSupport: 'Suporte Completo',
    description:
      'A clássica obra-prima do RPG tático da Square Enix retorna repaginada com combates táticos em grade no reino de Ivalice.'
  },
  {
    id: 'big-walk',
    pageUrl:
      'https://online-fix.me/games/adventure/17894-big-walk-po-seti.html',
    providerId: 'com.ghost.online-fix-source',
    providerName: 'Online-Fix',
    title: 'Big Walk',
    version: 'v1.0 (Online Fix)',
    size: '8.5 GB',
    uploadDate: 'Setembro de 2026',
    releaseDate: '2025',
    coverUrl: 'https://img.youtube.com/vi/yV0-MclnJ14/maxresdefault.jpg',
    platform: 'windows',
    genre: 'Aventura Cooperativa, Exploração',
    cracker: 'Online-Fix',
    uploader: 'Online-Fix',
    rating: '4.9/5',
    recommendPercent: '98%',
    developer: 'House House',
    publisher: 'Panic',
    deckCompatibility: 'Jogável',
    controllerSupport: 'Suporte Completo',
    description:
      'Embarque em uma expedição cooperativa com seus amigos em um mundo aberto vibrante com comunicação por rádio e quebra-cabeças.'
  },
  {
    id: 'kayak-vr',
    pageUrl: 'https://steamrip.com/kayak-vr-mirage-free-download/',
    providerId: 'com.ghost.steamrip-source',
    providerName: 'SteamRIP',
    title: 'Kayak VR: Mirage',
    version: 'Build 19061694',
    size: '26.8 GB',
    uploadDate: 'Setembro de 2026',
    releaseDate: '2022',
    coverUrl:
      'https://steamrip.com/wp-content/uploads/2026/09/Kayak_VR_Mirage_featured_steamrip.jpg',
    platform: 'windows',
    genre: 'Simulação, Realidade Virtual',
    cracker: 'Clean Steam Files',
    uploader: 'SteamRIP',
    rating: '4.8/5',
    recommendPercent: '95%',
    developer: 'Better Than Life',
    publisher: 'Better Than Life',
    deckCompatibility: 'Jogável',
    controllerSupport: 'Suporte Completo',
    description:
      'Navegue de caiaque por paisagens paradisíacas com física foto-realista da água.'
  },
  {
    id: 'how-to-fish',
    pageUrl: 'https://online-fix.me/games/arcade/how-to-fish.html',
    providerId: 'com.ghost.online-fix-source',
    providerName: 'Online-Fix',
    title: 'How to Fish',
    version: 'v1.0.12 (Online Fix)',
    size: '400 MB',
    uploadDate: 'Setembro de 2026',
    releaseDate: '2026',
    coverUrl: 'https://img.youtube.com/vi/Hg5pBDKCNFI/maxresdefault.jpg',
    platform: 'windows',
    genre: 'Simulação de Pesca, Co-op',
    cracker: 'Online-Fix',
    uploader: 'Online-Fix',
    rating: '4.7/5',
    recommendPercent: '94%',
    developer: 'Viking Games',
    publisher: 'Viking Games',
    deckCompatibility: 'Jogável',
    controllerSupport: 'Suporte Completo',
    description:
      'Simulador hilário com física cooperativa para até 4 jogadores náufragos pescando online.'
  },
  {
    id: 'blackwood',
    pageUrl: 'https://ankergames.net/game/blackwood',
    providerId: 'com.ghost.ankergames-source',
    providerName: 'AnkerGames',
    title: 'BLACKWOOD',
    version: 'Build 25375198',
    size: '12.3 GB',
    uploadDate: 'Setembro de 2026',
    releaseDate: '2026',
    coverUrl:
      'https://ankergames.net/uploads/poster/09-2026/cover-ES5rT0FBgH.jpg',
    platform: 'windows',
    genre: 'Terror de Sobrevivência',
    cracker: 'TENOKE',
    uploader: 'AnkerGames',
    rating: '4.8/5',
    recommendPercent: '96%',
    developer: 'Dark Forest Games',
    publisher: 'Dark Forest Games',
    deckCompatibility: 'Compatível (Verificado)',
    controllerSupport: 'Suporte Completo',
    description:
      'Aventure-se na escuridão misteriosa enfrentando entidades ancestrais nas florestas de Blackwood.'
  }
]

export type { SpotlightGameItem, StoreShelfItem } from 'common/types/plugins'
export const HOME_SPOTLIGHT_GAMES = DEFAULT_HOME_SPOTLIGHT_GAMES

export const ALPHABET_LIST = [
  'All',
  '0-9',
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
  'N',
  'O',
  'P',
  'Q',
  'R',
  'S',
  'T',
  'U',
  'V',
  'W',
  'X',
  'Y',
  'Z'
]

export const CATALOG_THEME_FILTERS = [
  { id: 'all', label: 'Todos' },
  { id: 'popular', label: 'Mais Populares', icon: faFire },
  { id: 'coop', label: 'Co-Op / Online', icon: faUsers },
  { id: 'action', label: 'Ação / Aventura', icon: faGamepad },
  { id: 'rpg', label: 'RPG / Tático', icon: faStar }
]

export const STORE_HIGHLIGHT_SHELVES = DEFAULT_STORE_HIGHLIGHT_SHELVES

export function renderProviderIcon(
  providerId: string,
  providerName: string,
  iconUrl?: string,
  size = 16
) {
  const id = providerId.toLowerCase()
  if (id.includes('steamrip')) {
    return (
      <img
        src={steamripLogo}
        alt="SteamRIP"
        style={{
          width: `${size + 2}px`,
          height: `${size + 2}px`,
          borderRadius: '50%',
          objectFit: 'cover',
          display: 'inline-block',
          verticalAlign: 'middle',
          boxShadow: '0 0 6px rgba(168, 85, 247, 0.45)'
        }}
      />
    )
  }
  if (id.includes('anker')) {
    return (
      <img
        src={ankerLogo}
        alt="AnkerGames"
        style={{
          width: `${size + 4}px`,
          height: `${size + 4}px`,
          borderRadius: '4px',
          objectFit: 'contain',
          display: 'inline-block',
          verticalAlign: 'middle',
          filter: 'drop-shadow(0 0 4px rgba(0, 255, 255, 0.5))'
        }}
      />
    )
  }
  if (id.includes('onlinefix') || id.includes('online-fix')) {
    return (
      <img
        src={onlineFixLogo}
        alt="Online-Fix"
        style={{
          width: `${size + 2}px`,
          height: `${size + 2}px`,
          borderRadius: '4px',
          objectFit: 'contain',
          display: 'inline-block',
          verticalAlign: 'middle',
          filter: 'drop-shadow(0 0 4px rgba(0, 229, 255, 0.5))'
        }}
      />
    )
  }
  if (id.includes('kryo')) {
    return (
      <img
        src={kryotoLogo}
        alt="Kryoto"
        style={{
          width: `${size + 4}px`,
          height: `${size + 4}px`,
          objectFit: 'contain',
          display: 'inline-block',
          verticalAlign: 'middle',
          filter: 'drop-shadow(0 0 3px rgba(255, 255, 255, 0.35))'
        }}
      />
    )
  }
  if (id.includes('astralgames') || id.includes('zeigames')) {
    const astral = id.includes('astralgames')
    return (
      <img
        src={astral ? astralGamesLogo : zeiGamesLogo}
        alt={astral ? 'AstralGames' : 'ZeiGames'}
        style={{
          width: `${size + 4}px`,
          height: `${size + 4}px`,
          objectFit: 'contain',
          display: 'inline-block',
          verticalAlign: 'middle',
          filter: astral
            ? 'drop-shadow(0 0 3px rgba(255, 255, 255, 0.35))'
            : 'drop-shadow(0 0 4px rgba(214, 30, 140, 0.5))'
        }}
      />
    )
  }
  if (id.includes('steamunderground')) {
    // Logo oficial é um letreiro horizontal: usa a altura do ícone e largura proporcional.
    return (
      <img
        src={steamUndergroundLogo}
        alt="SteamUnderground"
        style={{
          height: `${size + 2}px`,
          width: 'auto',
          maxWidth: `${(size + 2) * 4.8}px`,
          objectFit: 'contain',
          display: 'inline-block',
          verticalAlign: 'middle'
        }}
      />
    )
  }
  if (id.includes('recomp')) return <RecompLogo size={size + 2} />
  if (id.includes('nxbrew') || id.includes('nswgf')) {
    return (
      <FontAwesomeIcon
        icon={faGamepad}
        style={{ color: '#e52521', fontSize: `${size}px` }}
      />
    )
  }
  if (id.includes('romslab')) {
    return (
      <FontAwesomeIcon
        icon={faGamepad}
        style={{ color: '#ffb300', fontSize: `${size}px` }}
      />
    )
  }
  if (id.includes('dlpsgame')) {
    return (
      <FontAwesomeIcon
        icon={faGamepad}
        style={{ color: '#0070d1', fontSize: `${size}px` }}
      />
    )
  }
  if (id.includes('ziperto')) {
    return (
      <FontAwesomeIcon
        icon={faGamepad}
        style={{ color: '#a855f7', fontSize: `${size}px` }}
      />
    )
  }
  if (id.includes('orbispatches')) {
    return (
      <FontAwesomeIcon
        icon={faShieldAlt}
        style={{ color: '#38bdf8', fontSize: `${size}px` }}
      />
    )
  }
  if (id.includes('wiiudownloader')) {
    return (
      <FontAwesomeIcon
        icon={faDownload}
        style={{ color: '#009ac7', fontSize: `${size}px` }}
      />
    )
  }
  if (id.includes('retrovault')) {
    return (
      <FontAwesomeIcon
        icon={faGamepad}
        style={{ color: '#818cf8', fontSize: `${size}px` }}
      />
    )
  }
  if (id.includes('vimm')) {
    return (
      <FontAwesomeIcon
        icon={faGamepad}
        style={{ color: '#22c55e', fontSize: `${size}px` }}
      />
    )
  }
  if (iconUrl) {
    return (
      <img
        src={iconUrl}
        alt={providerName}
        style={{
          width: `${size + 1}px`,
          height: `${size + 1}px`,
          borderRadius: '4px',
          objectFit: 'contain'
        }}
      />
    )
  }
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: `${size + 3}px`,
        height: `${size + 3}px`,
        borderRadius: '4px',
        background: 'linear-gradient(135deg, #00f2fe, #4facfe)',
        color: '#041019',
        fontWeight: 900,
        fontSize: `${Math.max(10, size - 4)}px`,
        fontFamily: 'sans-serif',
        lineHeight: 1
      }}
    >
      {providerName ? providerName[0].toUpperCase() : 'A'}
    </span>
  )
}

export function formatPublicationDate(dateStr?: string): string | undefined {
  if (!dateStr) return undefined
  const clean = dateStr.trim()
  if (!clean) return undefined
  if (/^\d{4}$/.test(clean)) return clean

  const months: Record<string, string> = {
    jan: 'Janeiro',
    january: 'Janeiro',
    января: 'Janeiro',
    январь: 'Janeiro',
    feb: 'Fevereiro',
    february: 'Fevereiro',
    февраля: 'Fevereiro',
    февраль: 'Fevereiro',
    mar: 'Março',
    march: 'Março',
    марта: 'Março',
    март: 'Março',
    apr: 'Abril',
    april: 'Abril',
    апреля: 'Abril',
    апрель: 'Abril',
    may: 'Maio',
    май: 'Maio',
    jun: 'Junho',
    june: 'Junho',
    июня: 'Junho',
    июнь: 'Junho',
    jul: 'Julho',
    july: 'Julho',
    июля: 'Julho',
    июль: 'Julho',
    aug: 'Agosto',
    august: 'Agosto',
    августа: 'Agosto',
    август: 'Agosto',
    sep: 'Setembro',
    september: 'Setembro',
    сентября: 'Setembro',
    сентябрь: 'Setembro',
    oct: 'Outubro',
    october: 'Outubro',
    октября: 'Outubro',
    октябрь: 'Outubro',
    nov: 'Novembro',
    november: 'Novembro',
    ноября: 'Novembro',
    ноябрь: 'Novembro',
    dec: 'Dezembro',
    december: 'Dezembro',
    декабря: 'Dezembro',
    декабрь: 'Dezembro'
  }

  const m1 = clean.match(/^([a-zA-Z\u0400-\u04FF]+)\s+(\d{1,2}),?\s+(\d{4})/i)
  if (m1) {
    const k = m1[1].toLowerCase()
    const name = months[k] || months[k.slice(0, 3)] || m1[1]
    return `${m1[2]} de ${name} de ${m1[3]}`
  }

  const m2 = clean.match(/^(\d{1,2})\s+([a-zA-Z\u0400-\u04FF]+),?\s+(\d{4})/i)
  if (m2) {
    const k = m2[2].toLowerCase()
    const name = months[k] || months[k.slice(0, 3)] || m2[2]
    return `${m2[1]} de ${name} de ${m2[3]}`
  }

  const mDate = clean.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})/)
  if (mDate) {
    const day = parseInt(mDate[1], 10)
    const monthIdx = parseInt(mDate[2], 10) - 1
    const monthNames = [
      'Janeiro',
      'Fevereiro',
      'Março',
      'Abril',
      'Maio',
      'Junho',
      'Julho',
      'Agosto',
      'Setembro',
      'Outubro',
      'Novembro',
      'Dezembro'
    ]
    return `${day} de ${monthNames[monthIdx] || mDate[2]} de ${mDate[3]}`
  }

  const mIso = clean.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/)
  if (mIso) {
    const day = parseInt(mIso[3], 10)
    const monthIdx = parseInt(mIso[2], 10) - 1
    const monthNames = [
      'Janeiro',
      'Fevereiro',
      'Março',
      'Abril',
      'Maio',
      'Junho',
      'Julho',
      'Agosto',
      'Setembro',
      'Outubro',
      'Novembro',
      'Dezembro'
    ]
    return `${day} de ${monthNames[monthIdx] || mIso[2]} de ${mIso[1]}`
  }

  return clean
}

export function inferCategoryTag(title: string): string {
  const lower = title.toLowerCase()
  if (
    lower.includes('fighting') ||
    lower.includes('souls') ||
    lower.includes('tōkon') ||
    lower.includes('tokon') ||
    lower.includes('tekken') ||
    lower.includes('kombat') ||
    lower.includes('street fighter')
  ) {
    return 'Ação, Luta'
  }
  if (
    lower.includes('rpg') ||
    lower.includes('witcher') ||
    lower.includes('elden') ||
    lower.includes('final fantasy') ||
    lower.includes('baldur')
  ) {
    return 'RPG, Aventura'
  }
  if (
    lower.includes('racing') ||
    lower.includes('forza') ||
    lower.includes('speed') ||
    lower.includes('kart')
  ) {
    return 'Corrida, Simulação'
  }
  if (
    lower.includes('simulator') ||
    lower.includes('farm') ||
    lower.includes('inzoi') ||
    lower.includes('sims') ||
    lower.includes('parkitect')
  ) {
    return 'Simulação, Estratégia'
  }
  if (
    lower.includes('horror') ||
    lower.includes('resident evil') ||
    lower.includes('silent hill') ||
    lower.includes('outlast')
  ) {
    return 'Terror, Sobrevivência'
  }
  return 'Ação, Luta'
}

export interface GameInstallationStatus {
  status:
    | 'not_installed'
    | 'installed_up_to_date'
    | 'update_available'
    | 'migrate_available'
  installedGame?: ExternalInstallation
  currentVersion?: string
  newVersion?: string
}

export function getGameInstallationStatus(
  searchGame: GhostSearchResult,
  installations: ExternalInstallation[],
  localCandidates?: LocalCandidateGame[]
): GameInstallationStatus {
  const cleanSearch = cleanTitle(searchGame.title)

  let match = installations.find((inst) => {
    if (sameExternalGameIdentity(inst.game, searchGame)) {
      return true
    }
    if (inst.game.platform === searchGame.platform) {
      const cleanInst = cleanTitle(inst.game.title)
      if (cleanInst === cleanSearch && cleanInst.length > 2) return true
      if (cleanInst.includes(cleanSearch) || cleanSearch.includes(cleanInst)) {
        if (
          Math.min(cleanInst.length, cleanSearch.length) /
            Math.max(cleanInst.length, cleanSearch.length) >
          0.6
        ) {
          return true
        }
      }
    }
    return false
  })

  // Se encontrou em installations mas não tem diretório, busca em localCandidates
  if (match && !match.directory && localCandidates?.length) {
    const local = localCandidates.find(
      (c) => c.appName === match!.appName || cleanTitle(c.title) === cleanSearch
    )
    if (local?.directory) {
      match = {
        ...match,
        directory: local.directory,
        executable: match.executable || local.executable || ''
      }
    }
  }

  // Se não encontrou em installations, busca em localCandidates (jogos instalados na biblioteca/sideload)
  if (!match && localCandidates?.length) {
    const localMatch = localCandidates.find((cand) => {
      const cleanCand = cleanTitle(cand.title)
      if (cleanCand === cleanSearch && cleanCand.length > 2) return true
      if (cleanCand.includes(cleanSearch) || cleanSearch.includes(cleanCand)) {
        if (
          Math.min(cleanCand.length, cleanSearch.length) /
            Math.max(cleanCand.length, cleanSearch.length) >
          0.6
        ) {
          return true
        }
      }
      return false
    })

    if (localMatch) {
      match = {
        id: localMatch.appName,
        appName: localMatch.appName,
        directory: localMatch.directory || '',
        executable: localMatch.executable || '',
        installedAt: new Date().toISOString(),
        game: {
          id: localMatch.appName,
          title: localMatch.title,
          providerId: 'sideload',
          providerName: 'Biblioteca Local',
          version: localMatch.version || '1.0.0',
          platform: searchGame.platform || 'windows'
        },
        autoBackup: true,
        autoUpdate: true,
        linkedExisting: true,
        history: []
      }
    }
  }

  if (!match) {
    return { status: 'not_installed' }
  }

  const currentVer = match.game.version
  const newVer = searchGame.version
  const isSameStore = isMatchingProvider(
    match.game.providerId,
    searchGame.providerId
  )
  const hasFilesOnDisk = Boolean(match.executable)

  const comp = isNewerGameRelease(
    {
      version: currentVer,
      sourceDate: match.game.sourceDate,
      uploadDate: match.game.uploadDate
    },
    {
      version: newVer,
      sourceDate: searchGame.sourceDate,
      uploadDate: searchGame.uploadDate
    }
  )

  if (!hasFilesOnDisk) {
    if (!isSameStore) {
      return {
        status: 'migrate_available',
        installedGame: match,
        currentVersion: currentVer,
        newVersion: newVer
      }
    }
    if (comp.isNewer) {
      return {
        status: 'update_available',
        installedGame: match,
        currentVersion: currentVer,
        newVersion: newVer
      }
    }
    return {
      status: 'not_installed',
      installedGame: match,
      currentVersion: currentVer,
      newVersion: newVer
    }
  }

  if (comp.isNewer) {
    return {
      status: isSameStore ? 'update_available' : 'migrate_available',
      installedGame: match,
      currentVersion: currentVer,
      newVersion: newVer
    }
  }

  if (currentVer && newVer) {
    if (!isSameStore) {
      return {
        status: 'migrate_available',
        installedGame: match,
        currentVersion: currentVer,
        newVersion: newVer
      }
    }
    return {
      status: 'installed_up_to_date',
      installedGame: match,
      currentVersion: currentVer,
      newVersion: newVer
    }
  }

  if (!isSameStore) {
    return {
      status: 'migrate_available',
      installedGame: match,
      currentVersion: currentVer,
      newVersion: newVer
    }
  }

  return {
    status: 'installed_up_to_date',
    installedGame: match,
    currentVersion: currentVer,
    newVersion: newVer
  }
}

export function isMatchingProvider(a?: string, b?: string): boolean {
  if (!a || !b) return false
  if (a === b) return true
  const cleanA = a
    .toLowerCase()
    .replace(/^com\.ghost\./, '')
    .replace(/-source$/, '')
    .replace(/[^a-z0-9]/g, '')
  const cleanB = b
    .toLowerCase()
    .replace(/^com\.ghost\./, '')
    .replace(/-source$/, '')
    .replace(/[^a-z0-9]/g, '')
  return cleanA === cleanB || cleanA.includes(cleanB) || cleanB.includes(cleanA)
}

export function resolveCanonicalPluginId(
  providerId: string,
  availablePlugins: PluginInfo[] = []
): string {
  const match = availablePlugins.find((p) =>
    isMatchingProvider(p.id, providerId)
  )
  if (match) return match.id

  const clean = providerId.toLowerCase()
  if (clean.includes('anker')) return 'com.ghost.ankergames-source'
  if (clean.includes('steamrip')) return 'com.ghost.steamrip-source'
  if (clean.includes('onlinefix') || clean.includes('online-fix'))
    return 'com.ghost.online-fix-source'
  if (clean.includes('nxbrew')) return 'com.ghost.nxbrew-source'
  if (clean.includes('nswgf')) return 'com.ghost.nswgf-source'
  if (clean.includes('romslab')) return 'com.ghost.romslab-source'
  if (clean.includes('gamebounty')) return 'com.ghost.gamebounty-source'
  if (clean.includes('zeigames')) return 'com.ghost.zeigames-source'
  if (clean.includes('kryo')) return 'com.ghost.kryo-source'
  if (clean.includes('astralgames')) return 'com.ghost.astralgames-source'
  if (clean.includes('steamunderground'))
    return 'com.ghost.steamunderground-source'
  if (clean.includes('dlpsgame')) return 'com.ghost.dlpsgame-source'
  if (clean.includes('ziperto')) return 'com.ghost.ziperto-source'
  if (clean.includes('orbispatches')) return 'com.ghost.orbispatches-source'
  if (clean.includes('wiiudownloader')) return 'com.ghost.wiiudownloader-source'
  if (clean.includes('retrovault')) return 'com.ghost.retrovault-source'
  if (clean.includes('vimm')) return 'com.ghost.vimm-source'
  return providerId
}

export function buildFallbackDownloadSources(
  game: GhostSearchResult
): GhostDownloadSource[] {
  const sources: GhostDownloadSource[] = []
  const targetUrl =
    game.pageUrl && /^https?:\/\//i.test(game.pageUrl)
      ? game.pageUrl
      : game.id && /^https?:\/\//i.test(game.id)
        ? game.id
        : ''

  if (targetUrl) {
    sources.push({
      id: targetUrl,
      name: `🌐 Abrir Página Oficial · ${game.providerName}`,
      type: 'external',
      url: targetUrl
    })
  }
  return sources
}

export default function ExternalGamesScreen() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { state, error, refresh } = useExternalGames()
  const [plugins, setPlugins] = useState<PluginInfo[]>([])
  const [query, setQuery] = useState(
    () => params.get('q') || params.get('search') || ''
  )
  const [provider, setProvider] = useState(() => params.get('provider') || '')
  const [recompMode, setRecompMode] = useState(
    () => params.get('segment') === 'recomp'
  )
  // Addon Recomp ligado/desligado na página de Plugins.
  const [recompEnabled, setRecompEnabled] = useState(true)
  const [recompState, setRecompState] = useState<RecompState>()
  useEffect(() => {
    const apply = (next: RecompState) => {
      setRecompState(next)
      setRecompEnabled(next.settings.enabled)
      if (!next.settings.enabled) setRecompMode(false)
    }
    void window.api.recompGetState().then(apply)
    return window.api.onRecompUpdated((_event, next) => apply(next))
  }, [])
  // Muda quando uma instalação/preparo termina ou o catálogo é renovado: listas de recomps são relidas.
  const recompDoneKey = useMemo(
    () =>
      recompState
        ? Object.values(recompState.jobs)
            .filter((job) => job.status === 'done' || job.status === 'error')
            .map((job) => `${job.id}:${job.status}`)
            .sort()
            .join('|') +
          `#${Object.keys(recompState.installed).length}#${recompState.catalogCheckedAt || ''}`
        : '',
    [recompState]
  )
  // Prateleira "RecompLauncher" nos Destaques por Loja (instalados, com ROM e mais baixados primeiro).
  const [recompShelf, setRecompShelf] = useState<RecompListItem[]>([])
  // A prateleira sempre aparece: carregando, com erro (e botão de tentar de novo) ou com os recomps.
  const [recompShelfStatus, setRecompShelfStatus] = useState<
    'loading' | 'error' | 'ready'
  >('loading')
  const [recompShelfRetry, setRecompShelfRetry] = useState(0)
  useEffect(() => {
    if (!recompEnabled) {
      setRecompShelf([])
      return
    }
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // O catálogo pode estar sendo baixado de novo (ou a pasta de ROMs sendo lida): tenta mais vezes.
    const load = (attempt: number) =>
      window.api
        .recompList({ page: 1, pageSize: 24 })
        .then((result) => {
          if (!alive) return
          if (result.items.length) {
            setRecompShelf(result.items)
            setRecompShelfStatus('ready')
          } else if (attempt < 4)
            timer = setTimeout(() => load(attempt + 1), 8000)
          else setRecompShelfStatus('error')
        })
        .catch(() => {
          if (!alive) return
          if (attempt < 4) timer = setTimeout(() => load(attempt + 1), 8000)
          else setRecompShelfStatus('error')
        })
    if (!recompShelf.length) setRecompShelfStatus('loading')
    void load(0)
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recompEnabled, recompDoneKey, recompShelfRetry])
  // Recomps que batem com a busca geral (pílula Recomp com contador e prateleira nos resultados).
  const [recompResults, setRecompResults] = useState<RecompListItem[]>([])
  const recompSearchId = useRef(0)
  // Texto cortado nos cards da busca (nome, grupo, versão) rola sozinho para dar para ler.
  const pageRef = useRef<HTMLElement>(null)
  useAutoScrollOverflow(pageRef)
  // Recomp aberto em "Detalhes do jogo" (resultado da busca) e instalação pedida antes do setup de pastas.
  const [recompDetailId, setRecompDetailId] = useState('')
  // Recomp aberto pelo card do segmento Recomp (pode não estar nos resultados da busca).
  const [recompOpened, setRecompOpened] = useState<RecompListItem>()
  // Avisos de loja com erro fechados no X (voltam na próxima busca).
  const [dismissedSearchErrors, setDismissedSearchErrors] = useState<string[]>(
    []
  )
  const [recompInstallId, setRecompInstallId] = useState('')
  // Pasta/HD escolhido em "Instalar em" nos detalhes do recomp ('' = pasta de recomps configurada).
  const [recompTargetPath, setRecompTargetPath] = useState(
    () => localStorage.getItem('ghost_recomp_selected_install_path') || ''
  )
  const [recompTargetRoot, setRecompTargetRoot] = useState('')
  const [recompBusy, setRecompBusy] = useState(false)
  const [gameplayTitle, setGameplayTitle] = useState('')
  const searchRecomps = (
    term: string,
    keep = false,
    pinnedItem?: RecompListItem
  ) => {
    const id = ++recompSearchId.current
    if (!keep) {
      setRecompResults([])
      setRecompDetailId('')
    }
    if (!recompEnabled || !term.trim()) return
    window.api
      .recompList({ query: term.trim(), page: 1, pageSize: 24 })
      .then((result) => {
        if (id !== recompSearchId.current) return
        if (
          pinnedItem &&
          !result.items.some((entry) => entry.id === pinnedItem.id)
        ) {
          setRecompResults([pinnedItem, ...result.items])
        } else {
          setRecompResults(result.items)
        }
      })
      .catch(() => undefined)
  }
  // Quando o catálogo Recomp é renovado em segundo plano (ex.: após atualização de schema),
  // refaz automaticamente a busca de recomps ativa sem precisar digitar novamente.
  const prevRecompCatalogRef = useRef('')
  useEffect(() => {
    const checkedAt = recompState?.catalogCheckedAt || ''
    if (
      checkedAt &&
      prevRecompCatalogRef.current &&
      prevRecompCatalogRef.current !== checkedAt &&
      recompEnabled &&
      searched &&
      searchTerm.trim()
    ) {
      searchRecomps(searchTerm, true)
    }
    prevRecompCatalogRef.current = checkedAt
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recompState?.catalogCheckedAt])
  const onRecompAction = (action: RecompAction, id: string) => {
    void (async () => {
      setRecompBusy(true)
      try {
        let next: RecompState | undefined
        switch (action) {
          case 'install':
            // Sem pastas configuradas: abre o setup do segmento Recomp e instala ao salvar.
            if (!recompState?.configured) {
              setRecompInstallId(id)
              setProvider('')
              setRecompMode(true)
              return
            }
            next = await window.api.recompInstall(
              id,
              recompTargetPath || undefined
            )
            break
          case 'queueManual':
            next = await window.api.recompQueueManual(
              id,
              recompTargetPath || undefined
            )
            setMessage(
              'Adicionado à fila manual em Downloads (Baixando agora). Quando a ROM compatível estiver pronta, confirme em Downloads para iniciar.'
            )
            break
          case 'removeManual':
            next = await window.api.recompRemoveManual(id)
            break
          case 'reapply':
            next = await window.api.recompReapply(id)
            break
          case 'reinstall':
            next = await window.api.recompReinstall(id)
            break
          case 'uninstall':
            next = await window.api.recompUninstall(id, true)
            break
          case 'rom':
            next = await window.api.recompSetRom(id)
            break
          case 'clearRom':
            next = await window.api.recompClearRom(id)
            break
          case 'cancel':
            next = await window.api.recompCancel(id)
            break
          case 'dismiss':
            next = await window.api.recompDismissJob(id)
            break
        }
        if (next) setRecompState(next)
        if (action === 'rom' || action === 'clearRom' || action === 'uninstall')
          searchRecomps(searchTerm, true)
      } catch (err) {
        setMessage(
          (err instanceof Error ? err.message : String(err)).replace(
            /^Error invoking remote method '[^']+': (Error: )?/,
            ''
          )
        )
      } finally {
        setRecompBusy(false)
      }
    })()
  }
  const openRecompSegment = (name?: string) => {
    setProvider('')
    setQuery(name || '')
    setRecompMode(true)
  }
  const [search, setSearch] = useState<SourceSearchResponse>({
    games: [],
    errors: []
  })
  const [searched, setSearched] = useState(false)
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [searchProgress, setSearchProgress] = useState<SourceSearchProgress>()
  const [detailsLoading, setDetailsLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  // Avisos de confirmação somem sozinhos (erros ficam em `error`, que não some).
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 6000)
    return () => clearTimeout(timer)
  }, [message])
  const [selected, setSelected] = useState<GhostSearchResult>()
  const [selectedGroupKey, setSelectedGroupKey] = useState('')
  // Fonte escolhida automaticamente (primeiro grupo que chegou). Diferente de
  // uma escolha do usuário, não fixa o grupo: resultados que chegam depois
  // ainda podem levar ao grupo que corresponde à busca (ex.: PC antes do Switch).
  const autoSelectedRef = useRef<
    { providerId: string; id: string; pageUrl?: string } | undefined
  >(undefined)
  const isAutoSelected = (game?: GhostSearchResult) => {
    const auto = autoSelectedRef.current
    return Boolean(
      game &&
      auto &&
      isMatchingProvider(game.providerId, auto.providerId) &&
      (game.id === auto.id || (game.pageUrl && game.pageUrl === auto.pageUrl))
    )
  }
  const [sources, setSources] = useState<GhostDownloadSource[]>([])
  const [localGames, setLocalGames] = useState<LocalCandidateGame[]>([])
  const [replacement, _setReplacement] = useState(
    params.get('installation') || ''
  )
  const [installPaths, setInstallPaths] = useState<string[]>(() => {
    const saved = localStorage.getItem('ghost_external_install_paths')
    if (saved) {
      try {
        const parsed = JSON.parse(saved)
        if (Array.isArray(parsed) && parsed.length) return parsed
      } catch {}
    }
    return ['C:\\Ghost Games', 'D:\\Jogos']
  })
  const [selectedInstallPath, setSelectedInstallPath] = useState<string>(() => {
    const saved = localStorage.getItem('ghost_external_selected_install_path')
    return saved || 'C:\\Ghost Games'
  })
  const [showSettingsModal, setShowSettingsModal] = useState<boolean>(false)
  const [settingsActiveTab, setSettingsActiveTab] = useState<
    'pastas' | 'loja' | 'integracoes' | 'recomp' | 'instalados'
  >('pastas')
  const [customStoresList, setCustomStoresList] = useState<
    Array<{ id: string; name: string }>
  >([])
  const [selectedDefaultStore, setSelectedDefaultStore] = useState<string>(() =>
    getDefaultDownloadStoreId()
  )
  const [storeSaveSuccess, setStoreSaveSuccess] = useState<boolean>(false)
  const [integrationsState, setIntegrationsState] =
    useState<DownloadIntegrationsState>()
  const [torboxKey, setTorboxKey] = useState('')
  const [showTorboxKey, setShowTorboxKey] = useState(false)
  const [integrationsBusy, setIntegrationsBusy] = useState(false)
  const [integrationsNotice, setIntegrationsNotice] = useState('')
  const [replacementModal, setReplacementModal] = useState<{
    isOpen: boolean
    sourceId: string
    replaceId: string
    oldGame: {
      title: string
      providerName: string
      directory?: string
      version?: string
      savePath?: string
    }
    newGame: {
      title: string
      providerName: string
      version?: string
    }
    operation: 'update' | 'replace'
    targetDirectory?: string
  } | null>(null)
  const [youtubeModalOpen, setYoutubeModalOpen] = useState(false)
  const [currentVideoId, setCurrentVideoId] = useState<string | null>(null)
  const [youtubeLoading, setYoutubeLoading] = useState(false)
  const [portugueseDescriptions, setPortugueseDescriptions] = useState<
    Record<string, string>
  >({})
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [apiSuggestions, setApiSuggestions] = useState<string[]>([])
  // Recomps que batem com o que foi digitado (pelo jogo ou pelo nome do projeto).
  const [recompSuggestions, setRecompSuggestions] = useState<RecompListItem[]>(
    []
  )
  const [_selectedCategory, _setSelectedCategory] = useState('Todos')
  const [spotlightIndex, setSpotlightIndex] = useState(0)
  const [spotlightGames, setSpotlightGames] = useState<SpotlightGameItem[]>(
    () => {
      try {
        const cached = localStorage.getItem('ghost_external_spotlight_games')
        if (cached) {
          const parsed = JSON.parse(cached)
          if (Array.isArray(parsed) && parsed.length > 0) {
            const valid = parsed.filter(
              (sp: SpotlightGameItem) =>
                !isNonGameCard(sp.title, sp.game?.pageUrl || sp.game?.id)
            )
            if (valid.length > 0) return valid
          }
        }
      } catch {}
      return DEFAULT_HOME_SPOTLIGHT_GAMES
    }
  )
  const [storeShelves, setStoreShelves] = useState<StoreShelfItem[]>(() => {
    try {
      const cached = localStorage.getItem('ghost_external_store_shelves')
      if (cached) {
        const parsed = JSON.parse(cached)
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((s: StoreShelfItem) => ({
            ...s,
            games: (s.games || []).filter(
              (g: GhostSearchResult) =>
                !isNonGameCard(g.title, g.pageUrl || g.id)
            )
          }))
        }
      }
    } catch {}
    return DEFAULT_STORE_HIGHLIGHT_SHELVES
  })
  const [isRefreshingHome, setIsRefreshingHome] = useState(false)
  const [lastHomeSync, setLastHomeSync] = useState<number | null>(() => {
    try {
      const saved = localStorage.getItem('ghost_external_home_last_sync')
      return saved ? parseInt(saved, 10) : null
    } catch {
      return null
    }
  })

  const loadHomeContent = useCallback(async (forceRefresh = false) => {
    setIsRefreshingHome(true)
    try {
      const content = await window.api.externalGamesGetHomeContent({
        forceRefresh
      })
      if (content) {
        if (
          Array.isArray(content.spotlightGames) &&
          content.spotlightGames.length > 0
        ) {
          const validSpotlight = content.spotlightGames.filter(
            (sp) => !isNonGameCard(sp.title, sp.game?.pageUrl || sp.game?.id)
          )
          const finalSpotlight =
            validSpotlight.length > 0
              ? validSpotlight
              : DEFAULT_HOME_SPOTLIGHT_GAMES
          setSpotlightGames(finalSpotlight)
          try {
            localStorage.setItem(
              'ghost_external_spotlight_games',
              JSON.stringify(finalSpotlight)
            )
          } catch {}
        }
        if (Array.isArray(content.shelves) && content.shelves.length > 0) {
          const validShelves = content.shelves.map((s) => ({
            ...s,
            games: (s.games || []).filter(
              (g) => !isNonGameCard(g.title, g.pageUrl || g.id)
            )
          }))
          setStoreShelves(validShelves)
          try {
            localStorage.setItem(
              'ghost_external_store_shelves',
              JSON.stringify(validShelves)
            )
          } catch {}
        }
        if (content.updatedAt) {
          setLastHomeSync(content.updatedAt)
          try {
            localStorage.setItem(
              'ghost_external_home_last_sync',
              String(content.updatedAt)
            )
          } catch {}
        }
      }
    } catch (err) {
      console.warn(
        '[ExternalGames] Falha ao sincronizar destaques dinâmicos:',
        err
      )
    } finally {
      setIsRefreshingHome(false)
    }
  }, [])

  useEffect(() => {
    void loadHomeContent(false)
  }, [loadHomeContent])

  const requestNumber = useRef(0)
  const searchRequest = useRef('')
  const pendingSearchTerm = useRef('')
  // Pílula da última busca ('' = todas as fontes).
  const searchScope = useRef('')

  useEffect(() => {
    let pending: { id: string; progress: SourceSearchProgress } | undefined
    let flushTimer: ReturnType<typeof setTimeout> | undefined
    const flush = () => {
      if (flushTimer) {
        clearTimeout(flushTimer)
        flushTimer = undefined
      }
      const next = pending
      pending = undefined
      if (!next || next.id !== searchRequest.current) return
      setSearch(next.progress)
      setSearchProgress(next.progress)
      if (next.progress.completed === next.progress.total)
        setSearchLoading(false)
    }
    const remove = window.api.onExternalGamesSearchProgress(
      (_event, id, progress) => {
        if (id !== searchRequest.current) return
        pending = { id, progress }
        if (progress.completed === progress.total) {
          flush()
          return
        }
        if (!flushTimer) {
          flushTimer = setTimeout(flush, 100)
        }
      }
    )
    return () => {
      searchRequest.current = ''
      if (flushTimer) clearTimeout(flushTimer)
      remove()
    }
  }, [])
  const _installation = state.installations.find(
    (item) => item.id === replacement
  )

  // Estado do Catálogo "All Games" por loja
  const [catalogGames, setCatalogGames] = useState<GhostSearchResult[]>([])
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [catalogPage, setCatalogPage] = useState(1)
  const [catalogHasMore, setCatalogHasMore] = useState(true)
  const [catalogLetter, setCatalogLetter] = useState('All')
  const [catalogTheme, setCatalogTheme] = useState('all')
  const [catalogTotal, setCatalogTotal] = useState(0)
  const [catalogVerificationRequired, setCatalogVerificationRequired] =
    useState(false)
  const [catalogVerifying, setCatalogVerifying] = useState(false)
  const catalogRequestRef = useRef(0)

  const activeCatalogPlugin = useMemo(() => {
    if (!provider) return null
    return (
      plugins.find(
        (p) => isMatchingProvider(p.id, provider) || p.id === provider
      ) || null
    )
  }, [provider, plugins])

  const loadCatalog = useCallback(
    async (
      targetProvider: string,
      letter: string,
      theme: string,
      page: number
    ) => {
      if (!targetProvider) return
      const reqId = ++catalogRequestRef.current
      setCatalogLoading(true)
      if (page === 1) {
        setCatalogVerificationRequired(false)
      }

      try {
        const response = await window.api.externalGamesGetCatalog(
          targetProvider,
          {
            letter: letter === 'All' ? undefined : letter,
            theme: theme === 'all' ? undefined : theme,
            page
          }
        )
        if (catalogRequestRef.current !== reqId) return

        if (
          response &&
          Array.isArray(response.games) &&
          response.games.length > 0
        ) {
          setCatalogVerificationRequired(false)
          setCatalogGames((prev) =>
            page === 1 ? response.games : [...prev, ...response.games]
          )
          setCatalogHasMore(response.hasMore)
          if (response.totalEstimated) setCatalogTotal(response.totalEstimated)
        } else if (page === 1 && response?.verificationRequired) {
          setCatalogVerificationRequired(true)
          setCatalogGames([])
          setCatalogHasMore(false)
          setCatalogTotal(0)
        } else if (page === 1) {
          setCatalogVerificationRequired(false)
          const fallbackList: GhostSearchResult[] =
            (
              storeShelves.find(
                (s: StoreShelfItem) =>
                  isMatchingProvider(targetProvider, s.id) ||
                  targetProvider.toLowerCase().includes(s.id.toLowerCase())
              ) ||
              STORE_HIGHLIGHT_SHELVES.find(
                (s: StoreShelfItem) =>
                  isMatchingProvider(targetProvider, s.id) ||
                  targetProvider.toLowerCase().includes(s.id.toLowerCase())
              )
            )?.games || []

          let filteredFallback = fallbackList
          if (letter !== 'All') {
            if (letter === '0-9') {
              filteredFallback = filteredFallback.filter(
                (g: GhostSearchResult) => /^[0-9]/.test(g.title)
              )
            } else {
              filteredFallback = filteredFallback.filter(
                (g: GhostSearchResult) =>
                  g.title.toUpperCase().startsWith(letter.toUpperCase())
              )
            }
          }
          setCatalogGames(filteredFallback)
          setCatalogHasMore(false)
          setCatalogTotal(filteredFallback.length)
        }
      } catch (err) {
        if (catalogRequestRef.current !== reqId) return
        console.warn('Falha ao carregar catálogo da loja:', err)
        if (page === 1) {
          const fallbackList: GhostSearchResult[] =
            (
              storeShelves.find(
                (s: StoreShelfItem) =>
                  isMatchingProvider(targetProvider, s.id) ||
                  targetProvider.toLowerCase().includes(s.id.toLowerCase())
              ) ||
              STORE_HIGHLIGHT_SHELVES.find(
                (s: StoreShelfItem) =>
                  isMatchingProvider(targetProvider, s.id) ||
                  targetProvider.toLowerCase().includes(s.id.toLowerCase())
              )
            )?.games || []
          setCatalogGames(fallbackList)
          setCatalogHasMore(false)
          setCatalogTotal(fallbackList.length)
        }
      } finally {
        if (catalogRequestRef.current === reqId) {
          setCatalogLoading(false)
        }
      }
    },
    []
  )

  const handleVerifyCatalogSource = async () => {
    if (!provider || catalogVerifying) return
    setCatalogVerifying(true)
    try {
      const verified =
        await window.api.externalGamesVerifySourceAccess(provider)
      if (verified) {
        setCatalogVerificationRequired(false)
        setCatalogPage(1)
        void loadCatalog(provider, catalogLetter, catalogTheme, 1)
      }
    } catch (err) {
      console.warn('Falha ao verificar acesso à fonte:', err)
    } finally {
      setCatalogVerifying(false)
    }
  }

  const handleSelectLetter = (letter: string) => {
    setCatalogLetter(letter)
    setCatalogPage(1)
    void loadCatalog(provider, letter, catalogTheme, 1)
  }

  const handleSelectTheme = (theme: string) => {
    setCatalogTheme(theme)
    setCatalogPage(1)
    void loadCatalog(provider, catalogLetter, theme, 1)
  }

  const handleLoadMoreCatalog = () => {
    if (catalogLoading || !catalogHasMore) return
    const nextPage = catalogPage + 1
    setCatalogPage(nextPage)
    void loadCatalog(provider, catalogLetter, catalogTheme, nextPage)
  }

  const handleResetToHome = () => {
    setRecompMode(false)
    setRecompDetailId('')
    setRecompOpened(undefined)
    lastProcessedUrlQueryRef.current = null
    recompRouteTokenRef.current++
    searchRequest.current = ''
    requestNumber.current++
    setSearchLoading(false)
    setDetailsLoading(false)
    setQuery('')
    setSearched(false)
    setSelected(undefined)
    setSelectedGroupKey('')
    setProvider('')
    setSources([])
    setCatalogGames([])
    setCatalogLetter('All')
    setCatalogTheme('all')
    setCatalogPage(1)
    if (
      params.get('q') ||
      params.get('search') ||
      params.get('installation') ||
      params.get('recomp')
    ) {
      navigate('/external-games', { replace: true })
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleSelectHomeGame = (game: GhostSearchResult) => {
    const canonicalProviderId = resolveCanonicalPluginId(
      game.providerId,
      plugins
    )
    const normalizedGame: GhostSearchResult = {
      ...game,
      providerId: canonicalProviderId
    }

    setProvider('')
    setSearch((prev) => {
      const exists = prev.games.some(
        (g) =>
          (g.id === normalizedGame.id ||
            (g.pageUrl && g.pageUrl === normalizedGame.pageUrl)) &&
          isMatchingProvider(g.providerId, normalizedGame.providerId)
      )
      if (!exists) {
        return { ...prev, games: [normalizedGame, ...prev.games] }
      }
      return prev
    })
    const key = externalTitleGroupKey(
      normalizedGame.title,
      normalizedGame.platform || 'windows'
    )
    setSelectedGroupKey(key)
    setSelected(normalizedGame)
    void details(normalizedGame)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleOpenSpotlightTrailer = async (game: GhostSearchResult) => {
    handleSelectHomeGame(game)
    setYoutubeModalOpen(true)
    setYoutubeLoading(true)
    setCurrentVideoId(null)
    try {
      const videoId = await window.api.pluginsGetGameTrailer(
        getCanonicalGameTitle(game.title)
      )
      setCurrentVideoId(videoId)
    } catch {
      setCurrentVideoId(null)
    } finally {
      setYoutubeLoading(false)
    }
  }

  // Prateleira de recomps no padrão dos Destaques por Loja (home e resultados da busca).
  const renderRecompShelf = (
    shelfId: string,
    items: RecompListItem[],
    title: string,
    subtitle: string,
    allQuery?: string
  ) => (
    <div className="modernShelfSection" id={`shelf-scroll-wrapper-${shelfId}`}>
      <div className="modernShelfHeader">
        <div className="modernShelfTitleGroup">
          <div className="modernShelfIconWrapper theme-recomp">
            <RecompLogo size={18} />
          </div>
          <div className="modernShelfTitleText">
            <h3>
              {title}
              <span className="modernShelfTagBadge theme-recomp">Recomp</span>
            </h3>
            <span>{subtitle}</span>
          </div>
        </div>

        <div className="modernShelfControls">
          <button
            type="button"
            className="modernShelfNavBtn recompShelfAllBtn"
            onClick={() => openRecompSegment(allQuery)}
            title="Abrir o segmento Recomp com o catálogo completo"
          >
            Ver todos
          </button>
          <button
            type="button"
            className="modernShelfNavBtn"
            onClick={() => scrollShelf(shelfId, 'left')}
            title="Rolar para esquerda"
          >
            <FontAwesomeIcon icon={faChevronLeft} />
          </button>
          <button
            type="button"
            className="modernShelfNavBtn"
            onClick={() => scrollShelf(shelfId, 'right')}
            title="Rolar para direita"
          >
            <FontAwesomeIcon icon={faChevronRight} />
          </button>
        </div>
      </div>

      <div
        id={`shelf-scroll-${shelfId}`}
        className="modernShelfScroll"
        onWheel={(e) => {
          if (e.deltaY !== 0) {
            e.currentTarget.scrollLeft += e.deltaY
          }
        }}
      >
        {items.map((item) => (
          <div
            key={`recomp:${item.id}`}
            className="modernStoreCard theme-recomp"
            onClick={() => openRecompSegment(item.name)}
          >
            <div className="modernStoreCoverWrapper">
              <img
                className="modernStoreCoverImg"
                src={item.cover || item.hero || fallbackImage}
                alt={item.name}
                loading="lazy"
                decoding="async"
                onError={(e) => {
                  e.currentTarget.src = fallbackImage
                }}
              />
              <div className="modernStoreBadgeOnCover theme-recomp">
                <RecompLogo size={12} />
                <span>{item.originName}</span>
              </div>
              <div className="modernCardHoverAction">
                <FontAwesomeIcon icon={faDownload} />{' '}
                {item.installed ? 'Na Biblioteca' : 'Instalar'}
              </div>
            </div>

            <div className="modernStoreCardInfo">
              {/* Nome do jogo em destaque; o projeto recomp fica na linha de baixo. */}
              <div className="modernStoreCardTitle">
                {item.game || item.name}
              </div>
              <div className="modernStoreCardMeta">
                <span className="modernCardVersion">
                  {item.version
                    ? `v${item.version.replace(/^v/i, '')}`
                    : item.originName}
                </span>
                {item.size && (
                  <span className="modernCardSize">{item.size}</span>
                )}
              </div>
              <div className="modernStoreCardCracker">
                <CardExternalLink
                  url={recompLauncherUrl(item.id)}
                  siteName="RecompLauncher"
                />
                <span>
                  {item.installed
                    ? 'Instalado'
                    : item.rom
                      ? 'ROM encontrada'
                      : item.game
                        ? item.name
                        : 'RecompLauncher'}
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )

  const scrollShelf = (shelfId: string, direction: 'left' | 'right') => {
    const el = document.getElementById(`shelf-scroll-${shelfId}`)
    if (el) {
      const amount = direction === 'left' ? -420 : 420
      el.scrollBy({ left: amount, behavior: 'smooth' })
    }
  }

  const refreshLocalGames = () => {
    window.api
      ?.externalGamesLocalCandidates()
      .then(setLocalGames)
      .catch(() => {})
  }

  const loadCustomStores = () => {
    try {
      const raw = localStorage.getItem('heroic_custom_stores') || '[]'
      const parsed: Array<{ id: string; name: string }> = JSON.parse(raw)
      setCustomStoresList(parsed)
      setSelectedDefaultStore(getDefaultDownloadStoreId())
    } catch {
      setCustomStoresList([])
    }
  }

  const loadIntegrations = async () => {
    try {
      if (window.api?.downloadIntegrationsState) {
        const data = await window.api.downloadIntegrationsState()
        setIntegrationsState(data)
      }
    } catch (e) {
      console.error('Error loading integrations:', e)
    }
  }

  const handleOpenSettingsModal = (
    tab: 'pastas' | 'loja' | 'integracoes' | 'recomp' | 'instalados' = 'pastas'
  ) => {
    setSettingsActiveTab(tab)
    loadCustomStores()
    void loadIntegrations()
    setShowSettingsModal(true)
  }

  const handleSelectDefaultStore = (newStoreId: string) => {
    setSelectedDefaultStore(newStoreId)
    setDefaultDownloadStoreId(newStoreId)
    setStoreSaveSuccess(true)
    setTimeout(() => setStoreSaveSuccess(false), 3000)
  }

  const handleIntegrationsAct = async (action: DownloadIntegrationAction) => {
    setIntegrationsBusy(true)
    setIntegrationsNotice(
      action.type === 'connect-anker'
        ? 'Entre na conta pela janela oficial do AnkerGames.'
        : ''
    )
    try {
      const result = await window.api.downloadIntegrationsAction(action)
      if (result.success) {
        if (action.type === 'save-torbox') setTorboxKey('')
        setIntegrationsNotice('Operação concluída com sucesso.')
      } else {
        setIntegrationsNotice(result.error || 'Operação cancelada.')
      }
      const updated = await window.api.downloadIntegrationsState()
      setIntegrationsState(updated)
    } catch {
      setIntegrationsNotice('Não foi possível concluir a operação.')
    } finally {
      setIntegrationsBusy(false)
    }
  }

  const handleRemoveInstallation = async (
    instId: string,
    gameTitle: string
  ) => {
    try {
      const ok = await window.api.externalGamesRemoveInstallation(instId)
      if (ok) {
        setMessage(`"${gameTitle}" foi removido da lista de jogos instalados.`)
        refreshLocalGames()
        void refresh()
      } else {
        setMessage(`Não foi possível remover "${gameTitle}".`)
      }
    } catch (e) {
      console.error('Error removing external game:', e)
      setMessage(`Erro ao remover "${gameTitle}".`)
    }
  }

  useEffect(() => {
    refreshLocalGames()
    loadCustomStores()
    void loadIntegrations()

    const update = (items: PluginInfo[]) =>
      setPlugins(
        items.filter((item) => item.type === 'game-source' && item.isEnabled)
      )
    window.api
      .pluginsGetList()
      .then(update)
      .catch(() => setMessage('Falha ao carregar as fontes.'))
    const remove = window.api.onPluginsUpdated((_event, items) => {
      searchRequest.current = ''
      setSearchLoading(false)
      setDetailsLoading(false)
      requestNumber.current++
      update(items)
      setSelected(undefined)
      setSources([])
      setBusy(false)
    })

    let lastFocusTime = 0
    const onFocus = () => {
      const now = Date.now()
      if (now - lastFocusTime < 20000) {
        return
      }
      lastFocusTime = now
      refreshLocalGames()
      void refresh()
      loadCustomStores()
      void loadIntegrations()
    }
    const removeLibrary = window.api?.handleRefreshLibrary
      ? window.api.handleRefreshLibrary(() => {
          refreshLocalGames()
          void refresh()
        })
      : () => {}
    const handleStoreEvent = () => loadCustomStores()

    window.addEventListener('focus', onFocus)
    window.addEventListener('storage', handleStoreEvent)
    window.addEventListener('defaultDownloadStoreChanged', handleStoreEvent)

    return () => {
      requestNumber.current++
      remove()
      removeLibrary()
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('storage', handleStoreEvent)
      window.removeEventListener(
        'defaultDownloadStoreChanged',
        handleStoreEvent
      )
    }
  }, [refresh])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showSettingsModal) setShowSettingsModal(false)
        if (replacementModal) setReplacementModal(null)
        if (youtubeModalOpen) setYoutubeModalOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [showSettingsModal, replacementModal, youtubeModalOpen])

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setMessage('')
    try {
      await work()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function details(game: GhostSearchResult) {
    const current = ++requestNumber.current
    setDetailsLoading(true)
    setSelected(game)
    setSources([])
    await run(async () => {
      const canonicalProviderId = resolveCanonicalPluginId(
        game.providerId,
        plugins
      )
      const gameTargetId =
        game.pageUrl && /^https?:\/\//i.test(game.pageUrl)
          ? game.pageUrl
          : game.id
      const [options, fullDetails] = await Promise.all([
        window.api
          .pluginsGetDownloadSources(canonicalProviderId, gameTargetId)
          .catch(() => []),
        window.api
          .pluginsGetGameDetails(canonicalProviderId, gameTargetId)
          .catch(() => undefined)
      ])
      if (current === requestNumber.current) {
        const finalOptions =
          options && options.length > 0
            ? options
            : buildFallbackDownloadSources(game)

        setSources(finalOptions)
        if (fullDetails) {
          const preserveBestVersion = (
            existingVer?: string,
            detailsVer?: string
          ) => {
            if (!detailsVer) return existingVer
            if (!existingVer) return detailsVer
            if (/^v?(?:9(?:\.0)?|11|12)$/i.test(existingVer.trim()))
              return detailsVer
            return detailsVer
          }

          setSelected((prev) => {
            if (!prev) return prev
            const isTarget =
              (prev.id === fullDetails.id ||
                prev.pageUrl === fullDetails.pageUrl) &&
              isMatchingProvider(prev.providerId, fullDetails.providerId)
            if (!isTarget) return prev
            const bestVer = preserveBestVersion(
              prev.version,
              fullDetails.version
            )
            return { ...prev, ...fullDetails, version: bestVer }
          })
          setSearch((prev) => ({
            ...prev,
            games: prev.games.map((g) => {
              const isTarget =
                (g.id === fullDetails.id ||
                  (g.pageUrl && g.pageUrl === fullDetails.pageUrl)) &&
                isMatchingProvider(g.providerId, fullDetails.providerId)
              if (!isTarget) return g
              const bestVer = preserveBestVersion(
                g.version,
                fullDetails.version
              )
              return { ...g, ...fullDetails, version: bestVer }
            })
          }))
        }
        if (!finalOptions.length)
          setMessage('A fonte não disponibilizou opções de download.')
      }
    }).finally(() => {
      if (current === requestNumber.current) setDetailsLoading(false)
    })
  }

  async function action(command: ExternalGameAction) {
    await run(async () => {
      const result = await window.api.externalGamesAction(command)
      if (!result.success) {
        if (result.error) throw new Error(result.error)
        return
      }
      if (command.type === 'check-update') {
        if (result.update) {
          await details(result.update)
          setMessage(`Nova versão encontrada: ${result.update.version}`)
        } else
          setMessage('Nenhuma versão mais recente identificada nesta fonte.')
      } else setMessage('Operação concluída.')
      await refresh()
    })
  }

  const handleAddInstallPath = async () => {
    try {
      const result = await window.api.openDialog({
        buttonLabel: 'Selecionar Pasta',
        properties: ['openDirectory'],
        title: 'Escolha uma pasta para instalação de jogos'
      })
      if (result && typeof result === 'string') {
        const trimmed = result.trim()
        if (trimmed && !installPaths.includes(trimmed)) {
          const updated = [...installPaths, trimmed]
          setInstallPaths(updated)
          setSelectedInstallPath(trimmed)
          localStorage.setItem(
            'ghost_external_install_paths',
            JSON.stringify(updated)
          )
          localStorage.setItem('ghost_external_selected_install_path', trimmed)
        } else if (trimmed) {
          setSelectedInstallPath(trimmed)
          localStorage.setItem('ghost_external_selected_install_path', trimmed)
        }
      }
    } catch {
      // ignore
    }
  }

  // Recomps: a pasta configurada vem primeiro; escolher outro HD instala em <HD>\Alazter Games\Recomps.
  const recompConfiguredRoot = recompState?.settings.installDirectory || ''
  // Todos os HDs montados (C:..Z:), como o instalador de jogos da Biblioteca (getAvailableStorageDrives).
  const [recompDrives, setRecompDrives] = useState<
    Array<{ root: string; label: string; free: number }>
  >([])
  // Pastas de recomp salvas pelo usuário (separadas das pastas de jogos) e HDs detectados que ele escondeu.
  const readStoredList = (key: string): string[] => {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || '[]')
      return Array.isArray(parsed)
        ? parsed.filter((item) => typeof item === 'string')
        : []
    } catch {
      return []
    }
  }
  const [recompPaths, setRecompPaths] = useState<string[]>(() =>
    readStoredList('ghost_recomp_install_paths')
  )
  const [recompHiddenDrives, setRecompHiddenDrives] = useState<string[]>(() =>
    readStoredList('ghost_recomp_hidden_drives')
  )
  const saveRecompPaths = (next: string[]) => {
    setRecompPaths(next)
    localStorage.setItem('ghost_recomp_install_paths', JSON.stringify(next))
  }
  const saveRecompHiddenDrives = (next: string[]) => {
    setRecompHiddenDrives(next)
    localStorage.setItem('ghost_recomp_hidden_drives', JSON.stringify(next))
  }
  const recompDetailOpen =
    Boolean(recompDetailId) ||
    (showSettingsModal && settingsActiveTab === 'recomp')
  useEffect(() => {
    if (!recompDetailOpen || !window.api?.getAvailableStorageDrives) return
    let current = true
    const load = () =>
      window.api
        .getAvailableStorageDrives()
        .then(async (drives) => {
          // Mostra a pasta real de cada HD: reaproveita <HD>\Alazter Games\Recomps (ou Recomp) se já existir.
          const list = await Promise.all(
            drives
              .filter((drive) => /^[A-Z]:$/i.test(drive.letter))
              .map(async (drive) => {
                const root = `${drive.letter.toUpperCase()}\\`
                const folder = await window.api
                  .recompInstallRoot(root)
                  .catch(() => root)
                return {
                  root: folder || root,
                  label: drive.name || drive.letter,
                  free: drive.freeSpace
                }
              })
          )
          if (current) setRecompDrives(list)
        })
        .catch(() => undefined)
    // Uma leitura por abertura (sem recarregar a cada foco da janela, que acordava HDs parados).
    void load()
    return () => {
      current = false
    }
  }, [recompDetailOpen])
  const recompDestinationPaths = useMemo(() => {
    const saved = [
      ...new Map(
        [recompConfiguredRoot, ...recompPaths]
          .filter((path) => path && path.trim())
          .map((path) => [path.trim().toLowerCase(), path.trim()])
      ).values()
    ]
    // No recomp, qualquer pasta de um HD vira <HD>\Alazter Games\Recomps: só falta listar os HDs sem pasta salva.
    const usedDrives = new Set(
      saved.map((path) => path.slice(0, 2).toUpperCase())
    )
    return [
      ...saved,
      ...recompDrives
        .filter(
          (drive) =>
            !usedDrives.has(drive.root.slice(0, 2)) &&
            !recompHiddenDrives.includes(drive.root.slice(0, 2))
        )
        .map((drive) => drive.root)
    ]
  }, [recompConfiguredRoot, recompPaths, recompDrives, recompHiddenDrives])
  const recompDriveLabels = useMemo(() => {
    const byLetter = new Map(
      recompDrives.map((drive) => [drive.root.slice(0, 2), drive.label])
    )
    return Object.fromEntries(
      recompDestinationPaths
        .map((path) => [path, byLetter.get(path.slice(0, 2).toUpperCase())])
        .filter((entry): entry is [string, string] => Boolean(entry[1]))
    )
  }, [recompDestinationPaths, recompDrives])
  const recompDriveFree = useMemo(() => {
    const byLetter = new Map(
      recompDrives.map((drive) => [drive.root.slice(0, 2), drive.free])
    )
    return Object.fromEntries(
      recompDestinationPaths
        .map((path) => [path, byLetter.get(path.slice(0, 2).toUpperCase())])
        .filter((entry): entry is [string, number] => Number(entry[1]) > 0)
    )
  }, [recompDestinationPaths, recompDrives])
  const handleSelectRecompTarget = (path: string) => {
    const value =
      path.trim().toLowerCase() === recompConfiguredRoot.trim().toLowerCase()
        ? ''
        : path
    setRecompTargetPath(value)
    if (value) localStorage.setItem('ghost_recomp_selected_install_path', value)
    else localStorage.removeItem('ghost_recomp_selected_install_path')
  }
  const handleAddRecompTarget = async () => {
    try {
      const result = await window.api.openDialog({
        buttonLabel: 'Selecionar Pasta',
        properties: ['openDirectory'],
        title: 'Escolha o HD/pasta para instalar o recomp'
      })
      if (result && typeof result === 'string' && result.trim()) {
        const trimmed = result.trim()
        if (
          !recompPaths.some(
            (path) => path.toLowerCase() === trimmed.toLowerCase()
          )
        )
          saveRecompPaths([...recompPaths, trimmed])
        // Um HD escondido volta a aparecer quando o usuário escolhe uma pasta nele.
        const letter = trimmed.slice(0, 2).toUpperCase()
        if (recompHiddenDrives.includes(letter))
          saveRecompHiddenDrives(
            recompHiddenDrives.filter((item) => item !== letter)
          )
        handleSelectRecompTarget(trimmed)
      }
    } catch {
      // seletor fechado
    }
  }
  useEffect(() => {
    let current = true
    window.api
      .recompInstallRoot(recompTargetPath || undefined)
      .then((root) => {
        if (current) setRecompTargetRoot(root)
      })
      .catch(() => {
        if (current) setRecompTargetRoot('')
      })
    return () => {
      current = false
    }
  }, [recompTargetPath, recompConfiguredRoot])

  const handleSelectInstallPath = (path: string) => {
    setSelectedInstallPath(path)
    localStorage.setItem('ghost_external_selected_install_path', path)
  }

  const games = useMemo(() => {
    const pool = [...search.games]
    if (
      selected &&
      !pool.some(
        (g) =>
          (g.id === selected.id ||
            (g.pageUrl && g.pageUrl === selected.pageUrl)) &&
          isMatchingProvider(g.providerId, selected.providerId)
      )
    ) {
      pool.unshift(selected)
    }
    return pool.filter((game) => {
      if (
        selected &&
        (game.id === selected.id ||
          (game.pageUrl && game.pageUrl === selected.pageUrl)) &&
        isMatchingProvider(game.providerId, selected.providerId)
      ) {
        return true
      }
      const matchesStore =
        !provider || isMatchingProvider(game.providerId, provider)
      const hasPlugin =
        !plugins.length ||
        plugins.some((pl) => isMatchingProvider(pl.id, game.providerId))
      return matchesStore && hasPlugin
    })
  }, [search.games, selected, provider, plugins])

  const groupedGames = useMemo(() => groupGamesByTitle(games), [games])

  const activeGroup = useMemo(() => {
    if (!searched && !selected && !selectedGroupKey) {
      return undefined
    }
    if (selectedGroupKey) {
      const found = groupedGames.find((g) => g.key === selectedGroupKey)
      if (found) return found
    }
    if (selected && !isAutoSelected(selected)) {
      const found = groupedGames.find((g) =>
        g.allSources.some(
          (s) =>
            (s.id === selected.id ||
              (s.pageUrl && s.pageUrl === selected.pageUrl)) &&
            isMatchingProvider(s.providerId, selected.providerId)
        )
      )
      if (found) return found
      return groupGamesByTitle([selected])[0]
    }
    const instParam = params.get('installation')
    if (instParam) {
      const targetInst = state.installations?.find((i) => i.id === instParam)
      if (targetInst?.game?.title) {
        const cleanInstTitle = cleanTitle(targetInst.game.title)
        const found = groupedGames.find(
          (g) =>
            cleanTitle(g.mainGame.title) === cleanInstTitle &&
            g.platform === (targetInst.game.platform || 'windows')
        )
        if (found) return found
      }
    }
    if (query.trim()) {
      const cleanQ = cleanTitle(query.trim())
      // Compara pelo nome limpo do grupo (sem versão/plataforma); PC antes do Switch.
      const exactMatch = groupedGames.find(
        (g) =>
          cleanTitle(g.canonicalTitle) === cleanQ ||
          cleanTitle(g.mainGame.title) === cleanQ
      )
      if (exactMatch) return exactMatch
    }
    return groupedGames[0]
  }, [
    searched,
    selected,
    selectedGroupKey,
    groupedGames,
    query,
    params,
    state.installations
  ])

  const activeSource = useMemo(() => {
    if (!activeGroup) return undefined
    if (selected) {
      const match = activeGroup.allSources.find(
        (s) =>
          (s.id === selected.id ||
            (s.pageUrl && s.pageUrl === selected.pageUrl)) &&
          isMatchingProvider(s.providerId, selected.providerId)
      )
      if (match) return match
    }
    return activeGroup.allSources[0] || activeGroup.mainGame
  }, [activeGroup, selected])

  useEffect(() => {
    if (provider && !query.trim() && !searched && !activeGroup) {
      setCatalogLetter('All')
      setCatalogTheme('all')
      setCatalogPage(1)
      void loadCatalog(provider, 'All', 'all', 1)
    }
  }, [provider, query, searched, activeGroup, loadCatalog])

  const currentInstStatus = useMemo(() => {
    if (!activeSource) return { status: 'not_installed' as const }
    return getGameInstallationStatus(
      activeSource,
      state.installations,
      localGames
    )
  }, [activeSource, state.installations, localGames])

  const installedDirectory = currentInstStatus.installedGame?.directory

  const knownDetailsSources = useMemo(() => {
    if (!activeGroup) return []
    const matching = search.games.filter(
      (game) =>
        externalTitleGroupKey(game.title, game.platform || 'windows') ===
          activeGroup.key &&
        (!plugins.length ||
          plugins.some((plugin) =>
            isMatchingProvider(plugin.id, game.providerId)
          ))
    )
    return [
      ...new Map(
        [...matching, ...activeGroup.allSources].map((game) => [
          `${game.providerId}:${game.id}`,
          game
        ])
      ).values()
    ]
  }, [activeGroup, search.games, plugins])

  const {
    sources: detailsCoverSources,
    loading: storesLoading,
    failed: storesFailed
  } = useGameStoreSources(
    activeSource,
    knownDetailsSources,
    // Nos detalhes do jogo aparecem as fontes de todas as lojas, mesmo com uma pílula marcada.
    plugins.map((plugin) => plugin.id),
    // Só depois que a busca principal termina: o 1º resultado muda a cada loja
    // que responde, e cada troca disparava outra busca em todas as lojas.
    !searchLoading
  )
  const storeSearchResults = useMemo(
    () => [
      ...new Map(
        [...search.games, ...detailsCoverSources].map((game) => [
          `${game.providerId}:${game.pageUrl || game.id}`,
          game
        ])
      ).values()
    ],
    [search.games, detailsCoverSources]
  )

  const detailsAction = (() => {
    const version = activeSource ? detailsVersion(activeSource) : ''
    if (currentInstStatus.status === 'installed_up_to_date')
      return {
        label: 'Jogar agora',
        icon: faPlay,
        status: 'Instalado e atualizado'
      }
    if (currentInstStatus.status === 'update_available')
      return {
        label: 'Atualizar agora',
        icon: faBolt,
        status: `Atualização disponível · Instalado: ${currentInstStatus.currentVersion || 'Versão não informada'} → ${version}`
      }
    if (currentInstStatus.status === 'migrate_available')
      return {
        label: 'Migrar e baixar',
        icon: faExchangeAlt,
        status: `Migrar de ${currentInstStatus.installedGame?.game.providerName || 'outra fonte'} para ${activeSource?.providerName || 'a fonte selecionada'} · Saves preservados`
      }
    if (currentInstStatus.installedGame)
      return {
        label: 'Baixar e reinstalar',
        icon: faDownload,
        status: `Pasta preservada: ${currentInstStatus.installedGame.directory}`
      }
    return { label: 'Baixar e instalar', icon: faDownload, status: undefined }
  })()

  const effectiveInstallPaths = useMemo(() => {
    if (installedDirectory && installedDirectory.trim()) {
      const norm = installedDirectory.trim()
      const filtered = installPaths.filter(
        (p) => p.trim().toLowerCase() !== norm.toLowerCase()
      )
      return [norm, ...filtered]
    }
    return installPaths
  }, [installedDirectory, installPaths])

  useEffect(() => {
    if (installedDirectory && installedDirectory.trim()) {
      setSelectedInstallPath(installedDirectory.trim())
    }
  }, [installedDirectory])

  const handleDeleteSavedPath = (pathToDelete: string) => {
    const updated = installPaths.filter(
      (p) => p.toLowerCase() !== pathToDelete.toLowerCase()
    )
    setInstallPaths(updated)
    localStorage.setItem(
      'ghost_external_install_paths',
      JSON.stringify(updated)
    )

    if (
      selectedInstallPath.trim().toLowerCase() ===
      pathToDelete.trim().toLowerCase()
    ) {
      const fallback =
        (installedDirectory && installedDirectory.trim()) ||
        updated[0] ||
        'C:\\Ghost Games'
      setSelectedInstallPath(fallback)
      localStorage.setItem('ghost_external_selected_install_path', fallback)
    }
  }

  const handleResetSavedPaths = () => {
    const defaults = ['C:\\Ghost Games', 'D:\\Jogos']
    setInstallPaths(defaults)
    localStorage.setItem(
      'ghost_external_install_paths',
      JSON.stringify(defaults)
    )
    if (
      !defaults.some(
        (p) => p.toLowerCase() === selectedInstallPath.toLowerCase()
      ) &&
      selectedInstallPath.toLowerCase() !==
        (installedDirectory || '').toLowerCase()
    ) {
      const fallback = installedDirectory || defaults[0]
      setSelectedInstallPath(fallback)
      localStorage.setItem('ghost_external_selected_install_path', fallback)
    }
  }

  useEffect(() => {
    if (activeSource) {
      if (
        !selected ||
        selected.id !== activeSource.id ||
        selected.providerId !== activeSource.providerId
      ) {
        // Seleção automática: não fixa o grupo (ver autoSelectedRef).
        if (!selected || isAutoSelected(selected) || !selectedGroupKey)
          autoSelectedRef.current = {
            providerId: activeSource.providerId,
            id: activeSource.id,
            pageUrl: activeSource.pageUrl
          }
        setSelected(activeSource)
        void details(activeSource)
      }
    }
  }, [activeSource?.id, activeSource?.providerId])

  useEffect(() => {
    if (!activeGroup) return
    const groupKey = activeGroup.key
    if (portugueseDescriptions[groupKey]) return

    const candidateDesc =
      activeGroup.description ||
      activeGroup.mainGame.description ||
      activeGroup.allSources.find((s) => s.description)?.description

    window.api
      .pluginsGetPortugueseDescription(
        activeGroup.canonicalTitle,
        candidateDesc
      )
      .then((ptDesc) => {
        if (ptDesc) {
          setPortugueseDescriptions((prev) => ({
            ...prev,
            [groupKey]: ptDesc
          }))
        }
      })
      .catch(() => undefined)
  }, [activeGroup?.key, activeGroup?.canonicalTitle])

  const handleOpenYoutubeModal = async () => {
    if (!activeGroup) return
    setYoutubeModalOpen(true)
    if (activeGroup.youtubeVideoId) {
      setCurrentVideoId(activeGroup.youtubeVideoId)
      return
    }
    setYoutubeLoading(true)
    setCurrentVideoId(null)
    try {
      const videoId = await window.api.pluginsGetGameTrailer(
        activeGroup.canonicalTitle
      )
      setCurrentVideoId(videoId)
      if (videoId) {
        activeGroup.youtubeVideoId = videoId
      }
    } catch {
      setCurrentVideoId(null)
    } finally {
      setYoutubeLoading(false)
    }
  }

  // A pílula marcada limita a busca: só aquela loja (e sem recomps misturados).
  const executeSearch = (
    term: string,
    onlyProvider = provider,
    options?: { keepRecompDetailId?: string; pinnedRecomp?: RecompListItem }
  ) => {
    const trimmed = term.trim()
    if (!trimmed) return
    if (
      !options?.keepRecompDetailId &&
      searchRequest.current &&
      pendingSearchTerm.current === trimmed &&
      searchScope.current === onlyProvider
    )
      return
    searchScope.current = onlyProvider
    const id = crypto.randomUUID()
    searchRequest.current = id
    pendingSearchTerm.current = trimmed
    requestNumber.current++
    setSearchTerm(trimmed)
    setDismissedSearchErrors([])
    if (onlyProvider) setRecompResults([])
    else
      searchRecomps(
        trimmed,
        Boolean(options?.keepRecompDetailId),
        options?.pinnedRecomp
      )
    setSearchLoading(true)
    setBusy(false)
    setDetailsLoading(false)
    setSearchProgress(undefined)
    setSearch({ games: [], errors: [] })
    setSearched(true)
    setSelected(undefined)
    setSelectedGroupKey('')
    setSources([])
    setMessage('')
    // These disk scans already run on mount/focus and library events.
    void window.api
      .externalGamesSearch(trimmed, id, onlyProvider || undefined)
      .then((results) => {
        if (id === searchRequest.current) setSearch(results)
      })
      .catch((err) => {
        if (id === searchRequest.current)
          setMessage(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (id === searchRequest.current) {
          searchRequest.current = ''
          setSearchLoading(false)
        }
      })
  }

  const selectSearchProvider = (nextProvider: string) => {
    setRecompMode(false)
    setRecompDetailId('')
    requestNumber.current++
    setProvider(nextProvider)
    // Já buscou algo? Refaz a busca só na pílula nova (ou em todas, em "Todos").
    const term = (searchTerm || query).trim()
    if (
      term &&
      (searched || recompMode) &&
      nextProvider !== searchScope.current
    ) {
      executeSearch(term, nextProvider)
      return
    }
    const sameGame = nextProvider
      ? storeSearchResults.find(
          (game) =>
            isMatchingProvider(game.providerId, nextProvider) &&
            externalTitleGroupKey(game.title, game.platform || 'windows') ===
              activeGroup?.key
        )
      : activeSource
    setSelected(sameGame)
    setSelectedGroupKey(
      sameGame
        ? externalTitleGroupKey(sameGame.title, sameGame.platform || 'windows')
        : ''
    )
    if (
      sameGame &&
      sameGame.id === activeSource?.id &&
      sameGame.providerId === activeSource.providerId
    ) {
      void details(sameGame)
    } else {
      setSources([])
      setBusy(false)
      setDetailsLoading(false)
    }
  }

  const lastProcessedUrlQueryRef = useRef<string | null>(null)
  const recompRouteTokenRef = useRef(0)

  useEffect(() => {
    const recompParam = (params.get('recomp') || '').trim()
    const qParam = (params.get('q') || params.get('search') || '').trim()

    if (recompParam) {
      const urlKey = `recomp:${recompParam}:${qParam}`
      if (urlKey === lastProcessedUrlQueryRef.current) return
      lastProcessedUrlQueryRef.current = urlKey
      const token = ++recompRouteTokenRef.current

      setRecompMode(false)
      setProvider('')
      setRecompDetailId(recompParam)
      if (qParam) setQuery(qParam)
      window.scrollTo({ top: 0, behavior: 'smooth' })

      void (async () => {
        try {
          const [byId, versionInfo] = await Promise.all([
            window.api
              .recompList({ query: recompParam, page: 1, pageSize: 24 })
              .catch(() => ({
                items: [] as RecompListItem[],
                total: 0,
                page: 1,
                pageSize: 24
              })),
            window.api.recompVersionInfo?.(recompParam).catch(() => null)
          ])
          if (token !== recompRouteTokenRef.current) return

          const resolvedId = versionInfo?.id || recompParam
          const exact =
            byId.items.find((item) => item.id === resolvedId) ||
            byId.items.find((item) => item.id === recompParam) ||
            (byId.items.length === 1 ? byId.items[0] : undefined)

          if (exact) {
            setRecompOpened(exact)
            setRecompDetailId(exact.id)
            setRecompResults(byId.items)
            const searchTitle = (
              exact.game ||
              versionInfo?.gameTitle ||
              qParam ||
              exact.name ||
              ''
            ).trim()
            if (searchTitle) {
              setQuery(searchTitle)
              executeSearch(searchTitle, '', {
                keepRecompDetailId: exact.id,
                pinnedRecomp: exact
              })
            }
            return
          }

          if (qParam) {
            const byTitle = await window.api
              .recompList({ query: qParam, page: 1, pageSize: 24 })
              .catch(() => ({
                items: [] as RecompListItem[],
                total: 0,
                page: 1,
                pageSize: 24
              }))
            if (token !== recompRouteTokenRef.current) return
            const byTitleMatch =
              byTitle.items.find((item) => item.id === resolvedId) ||
              byTitle.items.find((item) => item.id === recompParam)
            if (byTitleMatch) {
              setRecompOpened(byTitleMatch)
              setRecompDetailId(byTitleMatch.id)
              setRecompResults(byTitle.items)
              const searchTitle = (
                byTitleMatch.game ||
                qParam ||
                byTitleMatch.name ||
                ''
              ).trim()
              setQuery(searchTitle)
              executeSearch(searchTitle, '', {
                keepRecompDetailId: byTitleMatch.id,
                pinnedRecomp: byTitleMatch
              })
              return
            }
          }

          setRecompDetailId('')
          if (qParam) {
            setQuery(qParam)
            executeSearch(qParam, '')
          }
        } catch {
          if (token !== recompRouteTokenRef.current) return
          setRecompDetailId('')
          if (qParam) {
            setQuery(qParam)
            executeSearch(qParam, '')
          }
        }
      })()
      return
    }

    if (qParam) {
      if (qParam !== lastProcessedUrlQueryRef.current) {
        lastProcessedUrlQueryRef.current = qParam
        setQuery(qParam)
        executeSearch(qParam)
        return
      }
    }

    const instParam = params.get('installation')
    if (instParam && !qParam) {
      if (instParam !== lastProcessedUrlQueryRef.current) {
        const found = state.installations.find((i) => i.id === instParam)
        if (found?.game?.title) {
          const term = found.game.title.trim()
          lastProcessedUrlQueryRef.current = instParam
          setQuery(term)
          executeSearch(term)
        }
      }
    }
  }, [params, state.installations])

  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      setApiSuggestions([])
      return
    }
    const timer = setTimeout(() => {
      window.api
        ?.pluginsGetGameSuggestions?.(trimmed)
        .then((items) => {
          if (Array.isArray(items)) {
            setApiSuggestions(items)
          }
        })
        .catch(() => {})
    }, 250)
    return () => clearTimeout(timer)
  }, [query])

  // Sugestões de recomps: no segmento Recomp e em "Todos" (com uma loja marcada, só a loja).
  useEffect(() => {
    const trimmed = query.trim()
    if (!recompEnabled || provider || trimmed.length < 2) {
      setRecompSuggestions([])
      return
    }
    let alive = true
    const timer = setTimeout(() => {
      window.api
        .recompList({
          query: trimmed,
          page: 1,
          pageSize: 5,
          skipRomMatch: true
        })
        .then((result) => alive && setRecompSuggestions(result.items))
        .catch(() => undefined)
    }, 250)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [query, recompEnabled, provider])

  const popularGameSuggestions = [
    'S.T.A.L.K.E.R. 2: Heart of Chornobyl',
    'S.T.A.L.K.E.R.: Shadow of Chernobyl',
    'Marvel Tokon: Fighting Souls',
    'inZOI',
    'Black Myth: Wukong',
    'Elden Ring: Shadow of the Erdtree',
    'Dragon Ball: Sparking! ZERO',
    'Grand Theft Auto V',
    'Cyberpunk 2077',
    "Baldur's Gate 3",
    'Forza Horizon 5',
    'Silent Hill 2',
    'God of War Ragnarök',
    'Red Dead Redemption 2',
    'Hogwarts Legacy',
    'F.E.A.R. 3',
    'Resident Evil 4',
    'Call of Duty: Modern Warfare'
  ]

  const suggestions = useMemo(() => {
    const trimmed = query.trim()
    if (trimmed.length < 1) return []

    const normQ = normalizeAcronymTitle(trimmed).toLowerCase()
    const rawLowerQ = trimmed.toLowerCase()

    const matchesTerm = (title: string) => {
      const lower = title.toLowerCase()
      if (lower.includes(rawLowerQ)) return true
      const normT = normalizeAcronymTitle(title).toLowerCase()
      if (normT.includes(normQ)) return true
      return false
    }

    const set = new Set<string>()

    // Prioridade 1: Sugestões retornadas pelo autocomplete da Steam
    for (const item of apiSuggestions) {
      if (matchesTerm(item)) set.add(item)
    }

    // Prioridade 2: Jogos populares / destaques locais
    for (const item of popularGameSuggestions) {
      if (matchesTerm(item)) set.add(item)
    }

    // Prioridade 3: Jogos da biblioteca local do usuário
    for (const g of localGames) {
      if (g.title && matchesTerm(g.title)) set.add(g.title)
    }

    // Prioridade 4: Jogos da busca anterior se houver
    for (const g of search.games) {
      const canonical = getCanonicalGameTitle(g.title)
      if (canonical && matchesTerm(canonical)) set.add(canonical)
    }

    return cleanGameSuggestions(set, 7).filter(matchesTerm)
  }, [query, apiSuggestions, localGames, search.games])

  async function freshInstallationStatus(game: GhostSearchResult) {
    try {
      const [next, local] = await Promise.all([
        window.api.externalGamesState(),
        window.api.externalGamesLocalCandidates()
      ])
      setLocalGames(local)
      await refresh()
      return getGameInstallationStatus(game, next.installations, local)
    } catch {
      setMessage(
        'Não foi possível verificar a instalação. Atualize a busca e tente novamente.'
      )
      return undefined
    }
  }

  const handlePrimaryAction = async () => {
    if (!activeSource) return
    const instStatus = await freshInstallationStatus(activeSource)
    if (!instStatus) return

    if (
      instStatus.status === 'installed_up_to_date' &&
      instStatus.installedGame?.appName
    ) {
      try {
        const result = await window.api.launch({
          appName: instStatus.installedGame.appName,
          runner: 'sideload'
        })
        if (result.status === 'error') {
          setMessage(
            'Não foi possível iniciar o jogo. Verifique as configurações.'
          )
        }
      } catch {
        setMessage('Não foi possível iniciar o jogo.')
      }
      return
    }

    await run(async () => {
      const options = sources.length
        ? sources
        : await window.api.pluginsGetDownloadSources(
            activeSource.providerId,
            activeSource.pageUrl || activeSource.id
          )
      setSources(options)
      if (!options.length) {
        setMessage('A fonte não disponibilizou opções de download.')
        return
      }

      let replaceId =
        instStatus.installedGame?.id || instStatus.installedGame?.appName
      if (
        instStatus.installedGame?.appName &&
        !state.installations.some((i) => i.id === replaceId)
      ) {
        try {
          const synced = await window.api.externalGamesGetOrCreateInstallation(
            instStatus.installedGame.appName
          )
          if (synced?.id) {
            replaceId = synced.id
          }
        } catch {
          // ignore
        }
      }

      void openChooseDownloadModal({
        game: activeSource,
        title: activeSource.title,
        cover: activeSource.coverUrl,
        version: getCardVersion(activeSource),
        providerName: activeSource.providerName,
        providerIcon: activeSource.providerIcon,
        providerId: activeSource.providerId,
        replaceInstallationId: replaceId,
        targetDirectory:
          selectedInstallPath ||
          instStatus.installedGame?.directory ||
          undefined,
        sources: options,
        availableSources: detailsCoverSources.length
          ? detailsCoverSources
          : [activeSource]
      })
    })
  }

  const activeManualQueueJob = useMemo(() => {
    if (!activeSource) return undefined
    return state.jobs.find(
      (job) =>
        job.status === 'manual-wait' &&
        ((job.game.id === activeSource.id &&
          job.game.providerId === activeSource.providerId) ||
          job.game.title.trim().toLowerCase() ===
            activeSource.title.trim().toLowerCase())
    )
  }, [activeSource, state.jobs])

  const handleQueueLater = async () => {
    if (!activeSource) return
    if (activeManualQueueJob) {
      navigate('/download-manager')
      if (window.location.hash !== '#/download-manager') {
        window.location.hash = '#/download-manager'
      }
      return
    }
    await run(async () => {
      const replaceId =
        currentInstStatus.installedGame?.id ||
        currentInstStatus.installedGame?.appName
      const res = await window.api.externalGamesQueueManual({
        game: activeSource,
        sourceId: '',
        replaceInstallationId: replaceId,
        targetDirectory:
          selectedInstallPath ||
          currentInstStatus.installedGame?.directory ||
          undefined
      })
      if (!res.success) {
        setMessage(
          res.error || 'Não foi possível adicionar o jogo à fila manual.'
        )
        return
      }
      await refresh()
      setMessage(
        `"${activeSource.title}" adicionado à fila manual em Downloads (Baixar mais tarde).`
      )
    })
  }

  async function checkDownloadConnection(sourceId?: string): Promise<boolean> {
    if (sources.find((source) => source.id === sourceId)?.type !== 'torbox')
      return true
    const integrations = await window.api.downloadIntegrationsState()
    if (integrations.torboxConfigured) return true
    setMessage(
      'O download ainda não começou: conecte o TorBox em Integrações de downloads e clique em Salvar e testar. Depois volte ao jogo e clique em Download.'
    )
    return false
  }

  const handleInstallFromSource = async (sourceId: string) => {
    if (!activeSource) return
    const instStatus = await freshInstallationStatus(activeSource)
    if (!instStatus) return
    await run(async () => {
      if (!(await checkDownloadConnection(sourceId))) return
      let replaceId =
        instStatus.installedGame?.id || instStatus.installedGame?.appName
      if (
        instStatus.installedGame?.appName &&
        !state.installations.some((i) => i.id === replaceId)
      ) {
        try {
          const synced = await window.api.externalGamesGetOrCreateInstallation(
            instStatus.installedGame.appName
          )
          if (synced?.id) {
            replaceId = synced.id
          }
        } catch {
          throw new Error(
            'Não foi possível validar o registro da instalação anterior. Atualize a busca e tente novamente.'
          )
        }
      }

      const result = await window.api.externalGamesInstall({
        game: activeSource,
        sourceId,
        replaceInstallationId: replaceId,
        targetDirectory:
          selectedInstallPath ||
          instStatus.installedGame?.directory ||
          undefined,
        confirmed: true
      })
      if (result.success) {
        setReplacementModal(null)
        navigate('/download-manager')
        if (window.location.hash !== '#/download-manager') {
          window.location.hash = '#/download-manager'
        }
      } else {
        setMessage(
          result.error ||
            'Não foi possível iniciar o download. Verifique as configurações.'
        )
        if (result.error) {
          throw new Error(result.error)
        }
      }
    })
  }

  const handleConfirmReplacement = async () => {
    if (!replacementModal || !activeSource) return
    const modalData = replacementModal
    setReplacementModal(null)
    await run(async () => {
      const result = await window.api.externalGamesInstall({
        game: activeSource,
        sourceId: modalData.sourceId,
        replaceInstallationId: modalData.replaceId,
        targetDirectory: modalData.targetDirectory,
        confirmed: true
      })
      if (result.success) {
        navigate('/download-manager')
        if (window.location.hash !== '#/download-manager') {
          window.location.hash = '#/download-manager'
        }
      } else {
        setMessage(result.error || 'Não foi possível iniciar a atualização.')
        if (result.error) {
          throw new Error(result.error)
        }
      }
    })
  }

  // Recomps da busca agrupados por jogo: cada grupo é um card em "Outros jogos encontrados" (versões juntas).
  const recompGroups = recompEnabled
    ? Object.values(
        recompResults.reduce<Record<string, RecompListItem[]>>(
          (groups, item) => {
            const key = recompGameKey(item)
            ;(groups[key] ||= []).push(item)
            return groups
          },
          {}
        )
      )
    : []
  const recompDetail = recompDetailId
    ? recompResults.find((item) => item.id === recompDetailId) ||
      recompShelf.find((item) => item.id === recompDetailId) ||
      (recompOpened?.id === recompDetailId ? recompOpened : undefined)
    : undefined
  // Todas as versões (projetos) do jogo, inclusive as com o nome do jogo escrito diferente
  // (ex.: "Pokémon Pokopia" e "Pokopia").
  const recompDetailVersions = recompDetail
    ? [
        ...new Map(
          [
            ...(recompGroups.find((group) =>
              group.some((item) => item.id === recompDetail.id)
            ) || [recompDetail]),
            ...recompResults.filter(
              (item) =>
                recompMatchesTitle(
                  item,
                  recompDetail.game || recompDetail.name
                ) || recompMatchesTitle(recompDetail, item.game || item.name)
            )
          ].map((item) => [item.id, item])
        ).values()
      ]
    : []
  // Recomps do mesmo jogo aparecem como fontes ao lado das lojas, nos detalhes do jogo.
  const recompSourcesForActiveGame = useMemo(
    () =>
      activeGroup && recompEnabled
        ? recompResults
            .filter((item) =>
              recompMatchesTitle(item, activeGroup.canonicalTitle)
            )
            .map(recompSourceCard)
        : [],
    [activeGroup, recompEnabled, recompResults]
  )
  // Com um recomp aberto, as lojas do mesmo jogo continuam como fontes ao lado dele.
  const storeGroupForRecomp = recompDetail
    ? groupedGames.find((group) =>
        recompMatchesTitle(recompDetail, group.canonicalTitle)
      )
    : undefined
  const selectStoreSourceFromRecomp = (source: GhostSearchResult) => {
    setRecompDetailId('')
    // Escolher uma fonte não troca a pílula: as outras lojas continuam nos cards.
    setSelectedGroupKey(
      externalTitleGroupKey(source.title, source.platform || 'windows')
    )
    setSelected(source)
    void details(source)
  }
  const openRecompDetail = (id: string) => {
    setRecompMode(false)
    setRecompDetailId(id)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  // Card do segmento Recomp: abre os detalhes completos e traz as outras versões do mesmo jogo.
  const openRecompFromSegment = (item: RecompListItem) => {
    setRecompOpened(item)
    searchRecomps(item.game || item.name, true)
    openRecompDetail(item.id)
  }
  const gameplayFor = gameplayTitle || activeGroup?.canonicalTitle || ''
  useEffect(() => {
    if (!youtubeModalOpen) setGameplayTitle('')
  }, [youtubeModalOpen])
  // Pedido de instalação via setup vale uma vez: ao sair do segmento Recomp, some.
  useEffect(() => {
    if (!recompMode) setRecompInstallId('')
  }, [recompMode])
  // Busca sem resultado nas lojas, mas com recomp: abre o mais bem avaliado.
  // Sem `recompDetailId` nas dependências: fechar os detalhes não deve reabri-los.
  useEffect(() => {
    if (searched && !searchLoading && !games.length && recompResults.length)
      setRecompDetailId((current) => current || recompResults[0].id)
  }, [searched, searchLoading, games.length, recompResults])
  const openGameplay = async (title: string) => {
    setGameplayTitle(title)
    setYoutubeModalOpen(true)
    setYoutubeLoading(true)
    setCurrentVideoId(null)
    try {
      setCurrentVideoId(await window.api.pluginsGetGameTrailer(title))
    } catch {
      setCurrentVideoId(null)
    } finally {
      setYoutubeLoading(false)
    }
  }

  return (
    <main
      ref={pageRef}
      className={`externalGamesPage${activeGroup || recompDetail ? ' hasGameDetails' : ''}`}
    >
      <div className="externalGamesContainer wide">
        {/* TOP BAR UNIFICADA COM AUTOCOMPLETE FLUTUANTE */}
        <div className="searchRowWrapper">
          <div className="externalUnifiedSearchRow">
            <button
              type="button"
              className={`externalHomeBtn ${!searched && !activeGroup && !query && !provider ? 'active' : ''}`}
              onClick={handleResetToHome}
              title="Página Inicial de Destaques"
              aria-label="Página Inicial"
            >
              <FontAwesomeIcon icon={faHome} />
            </button>
            <div className="externalSearchInputWrapper">
              <button
                type="button"
                className="externalSearchIconBtn"
                onClick={() => {
                  if (query.trim() && !recompMode) {
                    setShowSuggestions(false)
                    executeSearch(query)
                  }
                }}
                title="Pesquisar"
                aria-label={searchLoading ? 'Busca em andamento' : 'Pesquisar'}
              >
                <FontAwesomeIcon
                  icon={searchLoading ? faSpinner : faSearch}
                  spin={searchLoading}
                />
              </button>
              <input
                type="text"
                className="externalSearchInput"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setShowSuggestions(true)
                }}
                onFocus={() => setShowSuggestions(true)}
                onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setShowSuggestions(false)
                    if (!recompMode) executeSearch(query)
                  }
                }}
                placeholder={
                  recompMode
                    ? 'Filtrar recomps (Ex: Zelda, Mario, Banjo, Twilight Princess...)'
                    : 'Buscar Jogos (Ex: Marvel Tokon, inZOI, Dragon Ball, Elden Ring...)'
                }
              />
              {query && (
                <button
                  type="button"
                  className="externalSearchClearBtn"
                  onClick={() => {
                    searchRequest.current = ''
                    setSearchLoading(false)
                    setQuery('')
                    setShowSuggestions(false)
                  }}
                  title="Limpar busca"
                  aria-label="Limpar busca"
                >
                  <FontAwesomeIcon icon={faTimes} />
                </button>
              )}
            </div>
            {/* Configurações de Buscar Jogos: sempre no canto direito da barra de busca. */}
            <button
              type="button"
              className="externalHomeBtn externalSearchSettingsBtn"
              onClick={() => handleOpenSettingsModal('pastas')}
              title="Configurações de Buscar Jogos"
              aria-label="Configurações de Buscar Jogos"
            >
              <FontAwesomeIcon icon={faCog} />
            </button>
          </div>

          <SearchStatus
            loading={searchLoading}
            detailsLoading={detailsLoading}
            term={searchTerm}
            progress={searchProgress}
            resultCount={search.games.length}
          />

          {/* AUTOCOMPLETE DROPDOWN */}
          {showSuggestions &&
            ((!recompMode && suggestions.length > 0) ||
              recompSuggestions.length > 0) && (
              <div className="searchSuggestionsDropdown">
                {!recompMode && suggestions.length > 0 && (
                  <div className="suggestionHeader">
                    <FontAwesomeIcon
                      icon={faLightbulb}
                      style={{ color: '#00ffff' }}
                    />
                    <span>
                      Sugestões Rápidas (Pressione Enter ou clique para buscar)
                    </span>
                  </div>
                )}
                {(recompMode ? [] : suggestions).map((item) => (
                  <div
                    key={item}
                    className="suggestionItem"
                    onMouseDown={() => {
                      setQuery(item)
                      setShowSuggestions(false)
                      executeSearch(item)
                    }}
                  >
                    <div className="suggestionItemLeft">
                      <FontAwesomeIcon
                        icon={faGamepad}
                        className="suggestionGameIcon"
                      />
                      <span className="suggestionTitle">{item}</span>
                    </div>
                    <FontAwesomeIcon
                      icon={faSearch}
                      className="suggestionSearchIcon"
                    />
                  </div>
                ))}
                {recompSuggestions.length > 0 && (
                  <>
                    <div className="suggestionHeader">
                      <RecompLogo size={14} />
                      <span>Recomps (jogo e projeto)</span>
                    </div>
                    {recompSuggestions.map((item) => (
                      <div
                        key={item.id}
                        className="suggestionItem"
                        onMouseDown={() => {
                          setShowSuggestions(false)
                          if (recompMode) {
                            setQuery(item.name)
                            return
                          }
                          // Em "Todos": busca o jogo nas lojas e abre os detalhes deste recomp.
                          const game = item.game || item.name
                          setQuery(game)
                          executeSearch(game)
                          openRecompFromSegment(item)
                        }}
                      >
                        <div className="suggestionItemLeft">
                          <RecompLogo
                            size={14}
                            className="suggestionGameIcon"
                          />
                          <span className="suggestionTitle">
                            {item.game || item.name}
                            {item.game ? ` - ${item.name}` : ''}
                          </span>
                        </div>
                        <FontAwesomeIcon
                          icon={faSearch}
                          className="suggestionSearchIcon"
                        />
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
        </div>

        {/* LINHA 2: LOJAS SUPORTADAS (PILLS). Fora do bloco fixo: rolam com a página, só a barra de busca fica visível. */}
        <div className="externalStorePillsRow">
          <div
            className="externalFilterPills"
            onWheel={(e) => {
              if (e.deltaY !== 0) {
                e.currentTarget.scrollLeft += e.deltaY
              }
            }}
          >
            <button
              type="button"
              className={`externalPill ${!provider && !recompMode ? 'active' : ''}`}
              onClick={() => selectSearchProvider('')}
            >
              <FontAwesomeIcon
                icon={faLayerGroup}
                style={{ fontSize: '13px' }}
              />
              <span>Todos</span>
              {searched && storeSearchResults.length > 0 && (
                <span className="pillCountBadge">
                  {storeSearchResults.length}
                </span>
              )}
            </button>
            {recompEnabled && (
              <button
                type="button"
                className={`externalPill recompPill ${recompMode ? 'active' : ''}`}
                onClick={() => {
                  setShowSuggestions(false)
                  setRecompMode(!recompMode)
                }}
                title="Recomps: ports nativos para PC de jogos de console, usando a sua ROM"
              >
                <RecompLogo size={15} />
                <span>Recomp</span>
                {searched && recompResults.length > 0 && (
                  <span className="pillCountBadge">{recompResults.length}</span>
                )}
              </button>
            )}
            {plugins.map((plugin) => {
              const storeCount = storeSearchResults.filter((g) =>
                isMatchingProvider(g.providerId, plugin.id)
              ).length
              const isActive =
                !recompMode &&
                (provider === plugin.id ||
                  isMatchingProvider(provider, plugin.id))
              return (
                <button
                  key={plugin.id}
                  type="button"
                  className={`externalPill ${isActive ? 'active' : ''}`}
                  onClick={() =>
                    selectSearchProvider(isActive ? '' : plugin.id)
                  }
                >
                  {renderProviderIcon(
                    plugin.id,
                    plugin.name,
                    plugin.homepage
                      ? `${plugin.homepage}/favicon.ico`
                      : undefined,
                    13
                  )}
                  <span>{plugin.name}</span>
                  {searched && storeCount > 0 && (
                    <span className="pillCountBadge">{storeCount}</span>
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {/* NOTICES OU ERROS */}
        {(message || error) && (
          <div
            className="externalNotice"
            role="status"
            style={{ marginBottom: '16px', borderRadius: '10px' }}
          >
            {message || error}
          </div>
        )}

        {recompMode ? (
          <RecompPanel
            query={query}
            installId={recompInstallId}
            onOpen={openRecompFromSegment}
          />
        ) : !plugins.length ? (
          <section className="externalPanel">
            <FontAwesomeIcon icon={faPuzzlePiece} />
            <h2>Ative uma fonte de jogos</h2>
            <p>Instale um plugin de fonte para começar a buscar.</p>
            <Link to="/plugins">Abrir Plugins</Link>
          </section>
        ) : (
          <>
            {/* SEARCH ERRORS SE HOUVER */}
            {search.errors
              .filter((item) => !provider || item.providerId === provider)
              .filter(
                (item) => !dismissedSearchErrors.includes(item.providerId)
              )
              .map((item) => {
                const needsVerify = /verifica[cç][aã]o|cloudflare/i.test(
                  item.message
                )
                return (
                  <div
                    key={item.providerId}
                    className="externalNotice externalNoticeDismissible"
                    style={{ marginBottom: '10px', borderRadius: '8px' }}
                  >
                    <span>
                      {item.providerName}: {item.message}
                    </span>
                    {needsVerify && (
                      <button
                        type="button"
                        className="catalogVerifyBtn"
                        style={{
                          marginTop: 0,
                          marginLeft: '10px',
                          padding: '4px 10px',
                          fontSize: '12px'
                        }}
                        disabled={catalogVerifying}
                        onClick={async () => {
                          setCatalogVerifying(true)
                          try {
                            const verified =
                              await window.api.externalGamesVerifySourceAccess(
                                item.providerId
                              )
                            if (verified && query.trim()) {
                              setDismissedSearchErrors((previous) =>
                                previous.filter((id) => id !== item.providerId)
                              )
                              void executeSearch(query)
                            }
                          } finally {
                            setCatalogVerifying(false)
                          }
                        }}
                      >
                        <FontAwesomeIcon icon={faShieldAlt} />
                        <span>Confirmar verificação</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="externalNoticeClose"
                      onClick={() =>
                        setDismissedSearchErrors((previous) => [
                          ...previous,
                          item.providerId
                        ])
                      }
                      title="Fechar aviso"
                      aria-label={`Fechar aviso de ${item.providerName}`}
                    >
                      <FontAwesomeIcon icon={faTimes} />
                    </button>
                  </div>
                )
              })}

            {/* NOVO HERO SHOWCASE E VITRINE MODERNA DE JOGOS DESTAQUES (APENAS HOME QUANDO !provider) */}
            {!searched && !activeGroup && !recompDetail && !provider && (
              <div className="ghostHomeContainer">
                {/* 1. HERO SHOWCASE CINEMÁTICO WIDESCREEN */}
                {(() => {
                  const spotlight =
                    spotlightGames[spotlightIndex] ||
                    spotlightGames[0] ||
                    HOME_SPOTLIGHT_GAMES[0]
                  return (
                    <div className="homeModernHeroBanner">
                      <SpotlightArtwork spotlight={spotlight} />
                      <div className="modernHeroContent">
                        <div className="modernHeroBadgeRow">
                          <span className="modernHeroFireTag">
                            <FontAwesomeIcon icon={faFire} /> Jogo da Semana
                          </span>
                          <div className="modernHeroPillsRow">
                            {spotlight.tags.map((tag) => (
                              <span key={tag} className="modernHeroMetaPill">
                                {tag === 'PC Windows' && (
                                  <FontAwesomeIcon
                                    icon={faWindows}
                                    style={{ marginRight: '5px' }}
                                  />
                                )}
                                {tag.includes('Multiplayer') && (
                                  <FontAwesomeIcon
                                    icon={faUsers}
                                    style={{ marginRight: '5px' }}
                                  />
                                )}
                                {tag.includes('GhostShield') && (
                                  <FontAwesomeIcon
                                    icon={faShieldAlt}
                                    style={{ marginRight: '5px' }}
                                  />
                                )}
                                {tag.includes('Switch') && (
                                  <FontAwesomeIcon
                                    icon={faGamepad}
                                    style={{ marginRight: '5px' }}
                                  />
                                )}
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>

                        <h1 className="modernHeroTitle">{spotlight.title}</h1>
                        <p className="modernHeroDesc">
                          {spotlightDescription(spotlight)}
                        </p>

                        <div className="modernHeroActionRow">
                          <button
                            type="button"
                            className="modernHeroPrimaryBtn"
                            onClick={() => handleSelectHomeGame(spotlight.game)}
                          >
                            <FontAwesomeIcon icon={faDownload} />
                            <span>Baixar e Instalar</span>
                          </button>
                          <button
                            type="button"
                            className="modernHeroSecondaryBtn"
                            onClick={() =>
                              handleOpenSpotlightTrailer(spotlight.game)
                            }
                          >
                            <FontAwesomeIcon
                              icon={faPlay}
                              style={{ color: '#ff3344' }}
                            />
                            <span>Assistir Gameplay</span>
                          </button>
                        </div>
                      </div>

                      {/* INDICADOR DE PONTOS DO CARROSSEL */}
                      <div className="modernHeroDots">
                        {spotlightGames.map((item, idx) => (
                          <button
                            key={item.id}
                            type="button"
                            className={`modernHeroDot ${idx === spotlightIndex ? 'active' : ''}`}
                            onClick={() => setSpotlightIndex(idx)}
                            aria-label={`Ver ${item.title}`}
                          />
                        ))}
                      </div>
                    </div>
                  )
                })()}

                {/* 2. PRATELEIRAS HORIZONTAIS COM CARDS POR LOJA SUPORTADA */}
                <div className="modernStoreShelvesSection">
                  <div className="modernShelvesMainTitleRow">
                    <div className="modernShelvesMainTitle">
                      <FontAwesomeIcon
                        icon={faLayerGroup}
                        style={{ color: '#00ffff' }}
                      />
                      <span>Destaques por Loja</span>
                    </div>
                    <div className="modernShelvesRefreshActions">
                      {lastHomeSync && (
                        <span className="modernShelvesSyncTime">
                          Atualizado às{' '}
                          {new Date(lastHomeSync).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                      )}
                      <button
                        type="button"
                        className="modernShelvesRefreshBtn"
                        onClick={() => void loadHomeContent(true)}
                        disabled={isRefreshingHome}
                        title="Atualizar vitrine e prateleiras das lojas via Scrapling & Obscura"
                      >
                        <FontAwesomeIcon
                          icon={faSyncAlt}
                          spin={isRefreshingHome}
                        />
                        <span>
                          {isRefreshingHome
                            ? 'Atualizando...'
                            : 'Atualizar Destaques'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {recompEnabled &&
                    (recompShelf.length > 0 ? (
                      renderRecompShelf(
                        'recomp',
                        recompShelf,
                        'RecompLauncher',
                        'Ports nativos para PC de jogos de console. Use a ROM da sua pasta.'
                      )
                    ) : (
                      <div className="modernShelfSection recompShelfPlaceholder">
                        <div className="modernShelfHeader">
                          <div className="modernShelfTitleGroup">
                            <div className="modernShelfIconWrapper theme-recomp">
                              <RecompLogo size={18} />
                            </div>
                            <div className="modernShelfTitleText">
                              <h3>
                                RecompLauncher
                                <span className="modernShelfTagBadge theme-recomp">
                                  Recomp
                                </span>
                              </h3>
                              <span>
                                {recompShelfStatus === 'error'
                                  ? `Não foi possível ler o catálogo do RecompLauncher${recompState?.catalogError ? `: ${recompState.catalogError}` : '.'}`
                                  : 'Carregando o catálogo do RecompLauncher e a sua pasta de ROMs…'}
                              </span>
                            </div>
                          </div>
                          <div className="modernShelfControls">
                            {recompShelfStatus === 'error' ? (
                              <button
                                type="button"
                                className="modernShelfNavBtn recompShelfAllBtn"
                                onClick={() =>
                                  setRecompShelfRetry((value) => value + 1)
                                }
                              >
                                Tentar de novo
                              </button>
                            ) : (
                              <FontAwesomeIcon icon={faSpinner} spin />
                            )}
                            <button
                              type="button"
                              className="modernShelfNavBtn recompShelfAllBtn"
                              onClick={() => openRecompSegment()}
                            >
                              Ver todos
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}

                  {storeShelves.map((shelf) => (
                    <div
                      key={shelf.id}
                      className="modernShelfSection"
                      id={`shelf-scroll-wrapper-${shelf.id}`}
                    >
                      <div className="modernShelfHeader">
                        <div className="modernShelfTitleGroup">
                          <div
                            className={`modernShelfIconWrapper ${shelf.theme}`}
                          >
                            {shelf.id === 'ankergames' ? (
                              <img
                                src={ankerLogo}
                                alt="Anker"
                                style={{
                                  width: '18px',
                                  height: '18px',
                                  objectFit: 'contain'
                                }}
                              />
                            ) : shelf.id === 'steamrip' ? (
                              <img
                                src={steamripLogo}
                                alt="SteamRIP"
                                style={{
                                  width: '18px',
                                  height: '18px',
                                  borderRadius: '50%'
                                }}
                              />
                            ) : shelf.id === 'onlinefix' ? (
                              <img
                                src={onlineFixLogo}
                                alt="Online-Fix"
                                style={{
                                  width: '18px',
                                  height: '18px',
                                  objectFit: 'contain'
                                }}
                              />
                            ) : (
                              <FontAwesomeIcon
                                icon={faGamepad}
                                style={{ color: '#e52521', fontSize: '16px' }}
                              />
                            )}
                          </div>
                          <div className="modernShelfTitleText">
                            <h3>
                              {shelf.name}
                              <span
                                className={`modernShelfTagBadge ${shelf.theme}`}
                              >
                                {shelf.tag}
                              </span>
                            </h3>
                            <span>{shelf.subtitle}</span>
                          </div>
                        </div>

                        <div className="modernShelfControls">
                          <button
                            type="button"
                            className="modernShelfNavBtn"
                            onClick={() => scrollShelf(shelf.id, 'left')}
                            title="Rolar para esquerda"
                          >
                            <FontAwesomeIcon icon={faChevronLeft} />
                          </button>
                          <button
                            type="button"
                            className="modernShelfNavBtn"
                            onClick={() => scrollShelf(shelf.id, 'right')}
                            title="Rolar para direita"
                          >
                            <FontAwesomeIcon icon={faChevronRight} />
                          </button>
                        </div>
                      </div>

                      <div
                        id={`shelf-scroll-${shelf.id}`}
                        className="modernShelfScroll"
                        onWheel={(e) => {
                          if (e.deltaY !== 0) {
                            e.currentTarget.scrollLeft += e.deltaY
                          }
                        }}
                      >
                        {shelf.games.map((g) => (
                          <div
                            key={`${g.providerId}:${g.id}`}
                            className={`modernStoreCard ${shelf.theme}`}
                            onClick={() => handleSelectHomeGame(g)}
                          >
                            <div className="modernStoreCoverWrapper">
                              <PreferredGameCover
                                className="modernStoreCoverImg"
                                game={g}
                                placeholder={fallbackImage}
                                alt={g.title}
                                loading="lazy"
                                decoding="async"
                              />
                              <div
                                className={`modernStoreBadgeOnCover ${shelf.theme}`}
                              >
                                {renderProviderIcon(
                                  g.providerId,
                                  g.providerName,
                                  undefined,
                                  12
                                )}
                                <span>{g.providerName}</span>
                              </div>
                              {shelf.id === 'onlinefix' && (
                                <div className="modernMultiplayerBadgeOnCover">
                                  <FontAwesomeIcon icon={faUsers} /> Multiplayer
                                </div>
                              )}
                              <div className="modernCardHoverAction">
                                <FontAwesomeIcon icon={faDownload} /> Baixar
                              </div>
                            </div>

                            <div className="modernStoreCardInfo">
                              <div className="modernStoreCardTitle">
                                {getCanonicalGameTitle(g.title)}
                              </div>
                              <div className="modernStoreCardMeta">
                                <span className="modernCardVersion">
                                  {g.version
                                    ? `v${g.version}`
                                    : g.genre || 'Ação'}
                                </span>
                                <span className="modernCardSize">
                                  {g.size || '35 GB'}
                                </span>
                              </div>
                              <div className="modernStoreCardCracker">
                                <CardExternalLink
                                  url={gameSiteUrl(g)}
                                  siteName={g.providerName}
                                />
                                <span>{g.cracker || 'Ghost Verificado'}</span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* CATÁLOGO "ALL GAMES" DA LOJA QUANDO UM PROVEDOR ESTÁ SELECIONADO NA HOME */}
            {!searched &&
              !activeGroup &&
              !recompDetail &&
              Boolean(provider) && (
                <div className="ghostStoreCatalogContainer">
                  {/* 1. BANNER DO CATÁLOGO DA LOJA */}
                  <div className="catalogHeaderBanner">
                    <div className="catalogHeaderInfo">
                      <div className="catalogHeaderIcon">
                        {renderProviderIcon(
                          activeCatalogPlugin?.id || provider,
                          activeCatalogPlugin?.name || provider,
                          activeCatalogPlugin?.homepage
                            ? `${activeCatalogPlugin.homepage}/favicon.ico`
                            : undefined,
                          26
                        )}
                      </div>
                      <div className="catalogHeaderText">
                        <h3>
                          {activeCatalogPlugin?.name || 'Catálogo'} · Catálogo
                          de Jogos
                        </h3>
                        <p>
                          Explore e baixe todos os títulos disponíveis
                          diretamente dos repositórios oficiais com proteção de
                          saves GhostShield.
                        </p>
                      </div>
                    </div>
                    <div className="catalogHeaderBadge">
                      <FontAwesomeIcon
                        icon={faShieldAlt}
                        style={{ marginRight: '6px' }}
                      />
                      <span>
                        {catalogTotal > 0
                          ? `${catalogTotal.toLocaleString('pt-BR')} Jogos Disponíveis`
                          : `${catalogGames.length} Jogos Carregados`}
                      </span>
                    </div>
                  </div>

                  {/* 2. FILTROS RÁPIDOS (THEME PILLS) */}
                  <div className="catalogQuickFiltersRow">
                    {CATALOG_THEME_FILTERS.map((f) => {
                      const isActive = catalogTheme === f.id
                      return (
                        <button
                          key={f.id}
                          type="button"
                          className={`catalogQuickFilterPill ${isActive ? 'active' : ''}`}
                          onClick={() => handleSelectTheme(f.id)}
                        >
                          {f.icon && <FontAwesomeIcon icon={f.icon} />}
                          <span>{f.label}</span>
                        </button>
                      )
                    })}
                  </div>

                  {/* 3. BARRA ALFABÉTICA (BROWSE BY LETTER) */}
                  <div className="catalogAlphabetContainer">
                    <div className="catalogAlphabetTitle">
                      <FontAwesomeIcon icon={faLayerGroup} />
                      <span>Filtrar por Letra Inicial:</span>
                    </div>
                    <div className="catalogAlphabetButtons">
                      {ALPHABET_LIST.map((letra) => {
                        const isActive = catalogLetter === letra
                        return (
                          <button
                            key={letra}
                            type="button"
                            className={`catalogLetterBtn ${isActive ? 'active' : ''}`}
                            onClick={() => handleSelectLetter(letra)}
                          >
                            {letra}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* 4. GRADE DE JOGOS DO CATÁLOGO */}
                  <div className="catalogGridHeader">
                    <h4>
                      <span>Jogos Encontrados</span>
                      <span className="catalogCountBadge">
                        ({catalogGames.length})
                      </span>
                    </h4>
                  </div>

                  {catalogLoading && catalogGames.length === 0 ? (
                    <div className="catalogLoadingState">
                      <FontAwesomeIcon
                        icon={faSpinner}
                        spin
                        style={{ fontSize: '28px', color: '#00ffff' }}
                      />
                      <span>Carregando catálogo da loja...</span>
                    </div>
                  ) : catalogGames.length === 0 ? (
                    <div className="catalogEmptyState">
                      {catalogVerificationRequired ? (
                        <>
                          <FontAwesomeIcon
                            icon={faShieldAlt}
                            style={{ fontSize: '32px', color: '#00ffff' }}
                          />
                          <p className="catalogVerifyTitle">
                            {activeCatalogPlugin?.name || 'Esta fonte'} exige
                            verificação de acesso (Cloudflare).
                          </p>
                          <p className="catalogVerifySubtitle">
                            Conclua a verificação na janela do Ghost para
                            carregar o catálogo automaticamente.
                          </p>
                          <button
                            type="button"
                            className="catalogVerifyBtn"
                            disabled={catalogVerifying}
                            onClick={() => void handleVerifyCatalogSource()}
                          >
                            {catalogVerifying ? (
                              <>
                                <FontAwesomeIcon icon={faSpinner} spin />
                                <span>Aguardando verificação...</span>
                              </>
                            ) : (
                              <>
                                <FontAwesomeIcon icon={faShieldAlt} />
                                <span>Confirmar verificação</span>
                              </>
                            )}
                          </button>
                        </>
                      ) : (
                        <>
                          <FontAwesomeIcon
                            icon={faGamepad}
                            style={{ fontSize: '32px', color: '#64748b' }}
                          />
                          <p>
                            Nenhum jogo encontrado para esta letra ou filtro na
                            loja.
                          </p>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="catalogCardsGrid">
                      {catalogGames.map((game, index) => {
                        const displayVer = getCardVersion(game)
                        return (
                          <div
                            key={`${game.id}-${index}`}
                            className="catalogGameCard"
                            onClick={() => handleSelectHomeGame(game)}
                            title={`${game.title} - Clique para ver detalhes e instalar`}
                          >
                            {displayVer && (
                              <div className="catalogCardVersionBadge">
                                {displayVer}
                              </div>
                            )}
                            <PreferredGameCover
                              game={game}
                              placeholder={fallbackImage}
                              alt={game.title}
                              className="catalogCoverImg"
                            />
                            <div className="catalogCardMetaOverlay">
                              <span className="catalogCardTitle">
                                {game.title}
                              </span>
                              <div className="catalogCardSub">
                                <CardExternalLink
                                  url={gameSiteUrl(game)}
                                  siteName={game.providerName}
                                />
                                <span className="catalogCardGenre">
                                  {game.genre?.split(',')[0] ||
                                    game.mode ||
                                    'PC Game'}
                                </span>
                                {game.size && (
                                  <span className="catalogCardSize">
                                    {game.size}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {/* 5. BOTÃO CARREGAR MAIS */}
                  {catalogHasMore && catalogGames.length > 0 && (
                    <div className="catalogLoadMoreContainer">
                      <button
                        type="button"
                        className="catalogLoadMoreBtn"
                        onClick={handleLoadMoreCatalog}
                        disabled={catalogLoading}
                      >
                        {catalogLoading ? (
                          <>
                            <FontAwesomeIcon icon={faSpinner} spin />
                            <span>Carregando Mais Jogos...</span>
                          </>
                        ) : (
                          <>
                            <FontAwesomeIcon icon={faPlus} />
                            <span>Carregar Mais Jogos</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}

            {/* JOGO NÃO ENCONTRADO */}
            {searched &&
              !searchLoading &&
              !games.length &&
              !recompResults.length && (
                <div className="externalEmptyState">
                  <p>
                    Nenhum jogo encontrado para &ldquo;{searchTerm || query}
                    &rdquo;. Verifique o termo digitado ou ative mais fontes em
                    Plugins.
                  </p>
                </div>
              )}

            {/* RECOMP ABERTO: detalhes no padrão das lojas, com todas as versões do jogo */}
            {recompDetail && recompState && (
              <RecompDetails
                item={recompDetail}
                versions={recompDetailVersions}
                state={recompState}
                busy={recompBusy}
                onSelectVersion={setRecompDetailId}
                onAction={onRecompAction}
                onGameplay={() =>
                  void openGameplay(recompDetail.game || recompDetail.name)
                }
                storeSources={storeGroupForRecomp?.allSources}
                onSelectStoreSource={selectStoreSourceFromRecomp}
                folderActions={
                  <>
                    <button
                      type="button"
                      className="gdpButton gdpTextButton"
                      title="Gerenciar as pastas/HDs de instalação dos recomps"
                      onClick={() => handleOpenSettingsModal('recomp')}
                    >
                      <FontAwesomeIcon icon={faFolderOpen} /> Gerenciar pastas
                    </button>
                    <button
                      type="button"
                      className="gdpButton gdpTextButton"
                      title="Adicionar uma pasta/HD para instalar recomps"
                      onClick={() => void handleAddRecompTarget()}
                    >
                      <FontAwesomeIcon icon={faPlus} /> Adicionar pasta
                    </button>
                  </>
                }
                installDestination={(sameConsoleInstalled) => (
                  <InstallDestination
                    variant="inline"
                    pathLabels={recompDriveLabels}
                    knownFree={recompDriveFree}
                    paths={recompDestinationPaths}
                    value={recompTargetPath || recompConfiguredRoot}
                    installedSize={recompDetail.size}
                    busy={recompBusy}
                    isPlaying={false}
                    isReplacement={false}
                    actionLabel="Baixar e instalar"
                    actionIcon={faDownload}
                    // Com outro projeto do mesmo console instalado, o Instalar da versão pergunta migrar/manter.
                    showAction={!sameConsoleInstalled}
                    hint={
                      recompTargetRoot
                        ? `Pasta dos recomps neste HD: ${recompTargetRoot} (criada se faltar)`
                        : undefined
                    }
                    onChange={handleSelectRecompTarget}
                    onAdd={() => void handleAddRecompTarget()}
                    onManage={() => handleOpenSettingsModal('recomp')}
                    onAction={() => onRecompAction('install', recompDetail.id)}
                    onQueueLater={() =>
                      onRecompAction('queueManual', recompDetail.id)
                    }
                    isQueuedLater={Boolean(
                      recompState.manualQueue?.[recompDetail.id]
                    )}
                  />
                )}
              />
            )}

            {!recompDetail &&
              !recompDetailId &&
              activeGroup &&
              activeSource && (
                <GameDetailsPanel
                  game={activeSource}
                  title={activeGroup.canonicalTitle}
                  sources={detailsCoverSources}
                  extraSources={recompSourcesForActiveGame}
                  sourcesLoading={storesLoading}
                  sourcesFailed={storesFailed}
                  description={
                    portugueseDescriptions[activeGroup.key] ||
                    activeSource.description ||
                    activeGroup.description ||
                    ''
                  }
                  onGameplay={handleOpenYoutubeModal}
                  onSelectSource={(source) => {
                    if (source.providerId === 'recomp') {
                      openRecompDetail(source.id.replace(/^recomp:/, ''))
                      return
                    }
                    // Escolher uma fonte não troca a pílula: as outras lojas continuam nos cards.
                    setSelectedGroupKey(
                      externalTitleGroupKey(
                        source.title,
                        source.platform || 'windows'
                      )
                    )
                    void details(source)
                  }}
                >
                  <InstallDestination
                    paths={effectiveInstallPaths}
                    value={selectedInstallPath}
                    installedDirectory={installedDirectory}
                    installedSize={activeSource.installedSize}
                    busy={busy}
                    isPlaying={
                      currentInstStatus.status === 'installed_up_to_date'
                    }
                    isReplacement={Boolean(currentInstStatus.installedGame)}
                    actionLabel={detailsAction.label}
                    actionIcon={detailsAction.icon}
                    status={detailsAction.status}
                    onChange={handleSelectInstallPath}
                    onAdd={handleAddInstallPath}
                    onManage={() => handleOpenSettingsModal('pastas')}
                    onAction={() => void handlePrimaryAction()}
                    onQueueLater={() => void handleQueueLater()}
                    isQueuedLater={Boolean(activeManualQueueJob)}
                  />
                  {installedDirectory &&
                    selectedInstallPath.trim().toLowerCase() !==
                      installedDirectory.trim().toLowerCase() && (
                      <p className="gdpInstallStatus">
                        Nova pasta selecionada. A nova versão será instalada no
                        diretório escolhido.
                      </p>
                    )}
                  <details
                    className="gdpOptions"
                    key={`${activeSource.providerId}:${activeSource.id}`}
                  >
                    <summary>
                      Opções de download · {sources.length}{' '}
                      {sources.length === 1 ? 'servidor' : 'servidores'}
                    </summary>
                    {sources.length === 0 ? (
                      <p>
                        A fonte ainda não retornou espelhos diretos. O botão
                        principal consulta as opções disponíveis.
                      </p>
                    ) : (
                      sources.map((source) => (
                        <div className="gdpMirror" key={source.id}>
                          <span>{source.name}</span>
                          <button
                            type="button"
                            className="gdpButton"
                            disabled={busy}
                            onClick={() =>
                              void handleInstallFromSource(source.id)
                            }
                          >
                            <FontAwesomeIcon icon={faDownload} /> Baixar deste
                            servidor
                          </button>
                        </div>
                      ))
                    )}
                  </details>
                </GameDetailsPanel>
              )}

            {/* MINI-GRID DE OUTROS JOGOS ENCONTRADOS */}
            {(groupedGames.length > (recompDetail ? 0 : 1) ||
              recompGroups.some(
                (group) => !group.some((item) => item.id === recompDetail?.id)
              )) && (
              <section className="otherGamesSection">
                <span className="externalSectionLabel">
                  Outros jogos encontrados (
                  {groupedGames.filter(
                    (g) => recompDetail || g.key !== activeGroup?.key
                  ).length +
                    recompGroups.filter(
                      (group) =>
                        !group.some((item) => item.id === recompDetail?.id)
                    ).length}
                  ):
                </span>
                <div className="otherGamesGrid">
                  {groupedGames
                    .filter((g) => recompDetail || g.key !== activeGroup?.key)
                    .map((g) => (
                      <button
                        type="button"
                        key={g.key}
                        className="otherGameMiniCard"
                        onClick={() => {
                          setRecompDetailId('')
                          setSelectedGroupKey(g.key)
                          setSelected(g.mainGame)
                          void details(g.mainGame)
                          window.scrollTo({ top: 0, behavior: 'smooth' })
                        }}
                      >
                        <PreferredGameCover
                          className="otherGameMiniCover"
                          game={g.mainGame}
                          sources={g.allSources}
                          placeholder={fallbackImage}
                          alt={g.canonicalTitle}
                          loading="lazy"
                          decoding="async"
                        />
                        <div className="otherGameMiniInfo">
                          <h4 className="otherGameMiniTitle">
                            {g.canonicalTitle}
                          </h4>
                          <p className="otherGameMiniSub">
                            <CardExternalLink
                              url={gameSiteUrl(g.mainGame)}
                              siteName={g.mainGame.providerName}
                            />
                            {g.allSources.length}{' '}
                            {g.allSources.length === 1 ? 'fonte' : 'fontes'} ·{' '}
                            {isConsolePlatform(g.platform)
                              ? `ROM ${platformLabel(g.platform)}`
                              : 'PC Windows'}
                          </p>
                        </div>
                      </button>
                    ))}
                  {/* Recomps: um card por jogo, com as versões juntas (a recomendada na capa). */}
                  {recompGroups
                    .filter(
                      (group) =>
                        !group.some((item) => item.id === recompDetail?.id)
                    )
                    .map((group) => {
                      const main = group[0]
                      // Menor número da fila entre as versões do jogo (canto superior direito).
                      const position = group
                        .map((item) => recompState?.jobs[item.id]?.position)
                        .filter((value): value is number => Boolean(value))
                        .sort((a, b) => a - b)[0]
                      return (
                        <button
                          type="button"
                          key={`recomp:${main.id}`}
                          className="otherGameMiniCard recompMiniCard"
                          onClick={() => openRecompDetail(main.id)}
                        >
                          {position ? (
                            <QueueBadge
                              position={position}
                              className="corner"
                            />
                          ) : null}
                          <img
                            className="otherGameMiniCover"
                            src={main.cover || main.hero || fallbackImage}
                            alt={main.game || main.name}
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.src = fallbackImage
                            }}
                          />
                          <div className="otherGameMiniInfo">
                            <h4 className="otherGameMiniTitle">
                              {main.game || main.name}
                            </h4>
                            <p className="otherGameMiniSub">
                              <CardExternalLink
                                url={recompLauncherUrl(main.id)}
                                siteName="RecompLauncher"
                              />
                              {group.length}{' '}
                              {group.length === 1 ? 'versão' : 'versões'} ·
                              Recomp PC
                            </p>
                          </div>
                        </button>
                      )
                    })}
                </div>
              </section>
            )}

            {/* GERENCIAMENTO DE JOGOS INSTALADOS (SE HOUVER) */}
            {!!state.installations.length && (
              <div className="externalAdvancedFooter">
                <button
                  type="button"
                  className="externalManageInstalledFooterBtn"
                  onClick={() => handleOpenSettingsModal('instalados')}
                >
                  <FontAwesomeIcon icon={faGamepad} />
                  <span>
                    Gerenciar jogos externos instalados (
                    {state.installations.length})
                  </span>
                  <FontAwesomeIcon
                    icon={faChevronRight}
                    style={{ fontSize: '12px', opacity: 0.8 }}
                  />
                </button>
              </div>
            )}
          </>
        )}

        {/* MODAL DO YOUTUBE GAMEPLAY (REGRA 12 FECHAMENTO) */}
        {youtubeModalOpen && gameplayFor && (
          <div
            className="ghostYoutubeModalOverlay"
            onClick={() => setYoutubeModalOpen(false)}
          >
            <div
              className="ghostYoutubeModalCard"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="ghostYoutubeModalHeader">
                <div className="ghostYoutubeModalTitle">
                  <FontAwesomeIcon
                    icon={faYoutube}
                    style={{ color: '#ff0000', fontSize: '20px' }}
                  />
                  <span>Gameplay & Trailer — {gameplayFor}</span>
                </div>
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: '12px' }}
                >
                  {currentVideoId && (
                    <button
                      type="button"
                      className="ghostYoutubeExternalBtn"
                      onClick={() =>
                        window.api.openExternalUrl(
                          `https://www.youtube.com/watch?v=${currentVideoId}`
                        )
                      }
                      title="Abrir no navegador"
                    >
                      <FontAwesomeIcon icon={faExternalLinkAlt} />
                      <span>Abrir no YouTube</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="ghostYoutubeModalCloseBtn"
                    onClick={() => setYoutubeModalOpen(false)}
                    aria-label="Fechar"
                  >
                    <FontAwesomeIcon icon={faTimes} />
                  </button>
                </div>
              </div>
              <div className="ghostYoutubeVideoWrapper">
                {youtubeLoading ? (
                  <div className="ghostYoutubeLoading">
                    <FontAwesomeIcon
                      icon={faSpinner}
                      spin
                      style={{ fontSize: '36px', color: '#00ffff' }}
                    />
                    <p>Buscando trailer e gameplay oficial no YouTube...</p>
                  </div>
                ) : currentVideoId ? (
                  <iframe
                    src={`https://www.youtube-nocookie.com/embed/${currentVideoId}?autoplay=1`}
                    title={`Gameplay ${gameplayFor}`}
                    referrerPolicy="strict-origin-when-cross-origin"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                ) : (
                  <div className="ghostYoutubeFallback">
                    <FontAwesomeIcon
                      icon={faYoutube}
                      style={{ fontSize: '52px', color: '#ff4444' }}
                    />
                    <p>Prévia embutida não disponível diretamente.</p>
                    <button
                      type="button"
                      className="ghostYoutubeFallbackBtn"
                      onClick={() =>
                        window.api.openExternalUrl(
                          `https://www.youtube.com/results?search_query=${encodeURIComponent(
                            `${gameplayFor} gameplay trailer`
                          )}`
                        )
                      }
                    >
                      <FontAwesomeIcon icon={faPlay} />
                      <span>Assistir Gameplay no YouTube</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {replacementModal && replacementModal.isOpen && (
          <div
            className="ghostReplacementModalOverlay"
            onClick={() => setReplacementModal(null)}
          >
            <div
              className="ghostReplacementModalCard"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="ghostReplacementModalHeader">
                <div className="ghostReplacementModalTitle">
                  <FontAwesomeIcon
                    icon={
                      replacementModal.operation === 'update'
                        ? faSyncAlt
                        : faExchangeAlt
                    }
                    style={{ color: '#00ffff' }}
                  />
                  <span>
                    {replacementModal.operation === 'update'
                      ? 'Atualizar Jogo Externo'
                      : 'Trocar Fonte de Instalação'}
                  </span>
                </div>
                <button
                  type="button"
                  className="ghostReplacementModalCloseBtn"
                  onClick={() => setReplacementModal(null)}
                  aria-label="Fechar"
                >
                  <FontAwesomeIcon icon={faTimes} />
                </button>
              </div>

              <div className="ghostReplacementCompareRow">
                <div className="ghostReplacementGameCard oldSource">
                  <span className="sourceTag">Fonte Atual (Instalada)</span>
                  <h4 className="gameTitle">
                    {replacementModal.oldGame.title}
                  </h4>
                  <div className="badgeRow">
                    <span className="providerBadge">
                      {replacementModal.oldGame.providerName}
                    </span>
                    {replacementModal.oldGame.version && (
                      <span className="versionBadge">
                        {replacementModal.oldGame.version}
                      </span>
                    )}
                  </div>
                </div>

                <div className="ghostReplacementArrow">
                  <FontAwesomeIcon icon={faArrowRight} />
                </div>

                <div className="ghostReplacementGameCard newSource">
                  <span className="sourceTag">Nova Fonte (Alvo)</span>
                  <h4 className="gameTitle">
                    {replacementModal.newGame.title}
                  </h4>
                  <div className="badgeRow">
                    <span className="providerBadge new">
                      {replacementModal.newGame.providerName}
                    </span>
                    {replacementModal.newGame.version && (
                      <span className="versionBadge new">
                        {replacementModal.newGame.version}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="ghostReplacementNotice">
                <div className="shieldIcon">
                  <FontAwesomeIcon icon={faShieldAlt} />
                </div>
                <div className="shieldContent">
                  <strong>🛡️ Proteção de Saves GhostShield Ativa</strong>
                  <p>
                    Ao confirmar, o Ghost fará e verificará o backup dos saves e
                    apagará a instalação antiga para liberar espaço antes de
                    baixar o pacote. Se você cancelar depois da exclusão ou
                    ocorrer uma falha, o jogo ficará indisponível até concluir a
                    reinstalação. Mods e configurações não serão migrados.
                    Confirme que se trata do mesmo jogo e de uma edição
                    compatível.{' '}
                    <strong>Os saves terão backup automático</strong>; a
                    compatibilidade entre fontes depende do jogo.
                  </p>
                </div>
              </div>

              {(replacementModal.targetDirectory ||
                replacementModal.oldGame.directory) && (
                <div className="ghostReplacementFolderInfo">
                  <FontAwesomeIcon icon={faFolderOpen} />
                  <span>
                    Instalar em:{' '}
                    <strong>
                      {replacementModal.targetDirectory ||
                        replacementModal.oldGame.directory}
                    </strong>
                  </span>
                </div>
              )}

              <div className="ghostReplacementModalFooter">
                <button
                  type="button"
                  className="ghostReplacementBtnCancel"
                  onClick={() => setReplacementModal(null)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="ghostReplacementBtnConfirm"
                  onClick={handleConfirmReplacement}
                >
                  <FontAwesomeIcon
                    icon={
                      replacementModal.operation === 'update'
                        ? faSyncAlt
                        : faCheckCircle
                    }
                  />
                  <span>
                    {replacementModal.operation === 'update'
                      ? 'Atualizar e Preservar Saves'
                      : 'Reinstalar e Preservar Saves'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL CYBER NEON: CONFIGURAÇÕES DE BUSCAR JOGOS (4 ABAS: PASTAS, LOJA, INTEGRAÇÕES E JOGOS INSTALADOS) */}
        {showSettingsModal && (
          <div
            className="ghostPathsModalOverlay"
            onClick={() => setShowSettingsModal(false)}
          >
            <div
              className="ghostPathsModalCard ghostSettingsModalExpandedCard"
              onClick={(e) => e.stopPropagation()}
            >
              {/* CABEÇALHO DO MODAL */}
              <div className="ghostPathsModalHeader">
                <div className="ghostPathsModalTitleGroup">
                  <div className="ghostPathsModalIcon">
                    <FontAwesomeIcon icon={faCog} />
                  </div>
                  <div className="ghostPathsModalTitles">
                    <h3>Configurações de Buscar Jogos</h3>
                    <p>
                      Gerencie pastas de instalação, loja de destino,
                      integrações e jogos instalados.
                    </p>
                  </div>
                </div>
                {/* Botão Fechar Regra 12: SVG faTimes sem moldura */}
                <button
                  type="button"
                  className="ghostPathsModalCloseBtn"
                  onClick={() => setShowSettingsModal(false)}
                  aria-label="Fechar"
                >
                  <FontAwesomeIcon icon={faTimes} />
                </button>
              </div>

              {/* BARRA DE NAVEGAÇÃO DAS 4 ABAS */}
              <div className="ghostSettingsTabsNav">
                <button
                  type="button"
                  className={`ghostSettingsTabBtn ${settingsActiveTab === 'pastas' ? 'active' : ''}`}
                  onClick={() => setSettingsActiveTab('pastas')}
                >
                  <FontAwesomeIcon icon={faFolder} />
                  <span>Pastas de Instalação</span>
                </button>
                <button
                  type="button"
                  className={`ghostSettingsTabBtn ${settingsActiveTab === 'loja' ? 'active' : ''}`}
                  onClick={() => setSettingsActiveTab('loja')}
                >
                  <FontAwesomeIcon icon={faStore} />
                  <span>Loja de Destino</span>
                </button>
                <button
                  type="button"
                  className={`ghostSettingsTabBtn ${settingsActiveTab === 'integracoes' ? 'active' : ''}`}
                  onClick={() => setSettingsActiveTab('integracoes')}
                >
                  <FontAwesomeIcon icon={faBolt} />
                  <span>TorBox & AnkerGames</span>
                </button>
                {recompEnabled && (
                  <button
                    type="button"
                    className={`ghostSettingsTabBtn ${settingsActiveTab === 'recomp' ? 'active' : ''}`}
                    onClick={() => setSettingsActiveTab('recomp')}
                  >
                    <RecompLogo size={16} />
                    <span>Recomp</span>
                  </button>
                )}
                <button
                  type="button"
                  className={`ghostSettingsTabBtn ${settingsActiveTab === 'instalados' ? 'active' : ''}`}
                  onClick={() => setSettingsActiveTab('instalados')}
                >
                  <FontAwesomeIcon icon={faGamepad} />
                  <span>Jogos Instalados ({state.installations.length})</span>
                </button>
              </div>

              {/* CORPO DA ABA SELECIONADA */}
              <div className="ghostSettingsTabContent">
                {/* ABA 1: PASTAS DE INSTALAÇÃO */}
                {settingsActiveTab === 'pastas' && (
                  <div className="ghostSettingsTabPane">
                    {installedDirectory && (
                      <div className="ghostPathsInstalledDirHighlight">
                        <div className="ghostPathsInstalledDirLeft">
                          <span className="installedDirIcon">
                            <FontAwesomeIcon icon={faCheckCircle} />
                          </span>
                          <div className="installedDirTexts">
                            <div className="installedDirTitle">
                              Pasta Atual do Jogo (Detectada no Disco)
                            </div>
                            <div
                              className="installedDirPath"
                              title={installedDirectory}
                            >
                              {installedDirectory}
                            </div>
                          </div>
                        </div>
                        <span className="installedDirBadge">In-Place</span>
                      </div>
                    )}

                    <div className="ghostPathsListSection">
                      <div className="ghostPathsListHeader">
                        <span className="ghostPathsListTitle">
                          Pastas Salvas no Histórico
                          <span className="ghostPathsListCountBadge">
                            {installPaths.length}
                          </span>
                        </span>
                        <span className="ghostPathsListHint">
                          Clique na lixeira para remover
                        </span>
                      </div>

                      <div className="ghostPathsListContainer">
                        {installPaths.length === 0 ? (
                          <div className="ghostPathsEmptyState">
                            <FontAwesomeIcon icon={faFolder} />
                            <p>
                              Nenhuma pasta personalizada cadastrada. O Ghost
                              utilizará o diretório padrão.
                            </p>
                          </div>
                        ) : (
                          installPaths.map((path) => {
                            const isCurrentSelected =
                              selectedInstallPath.trim().toLowerCase() ===
                              path.trim().toLowerCase()
                            return (
                              <div className="ghostPathItemRow" key={path}>
                                <div className="ghostPathItemInfo">
                                  <span className="ghostPathItemIcon">
                                    <FontAwesomeIcon icon={faFolder} />
                                  </span>
                                  <span
                                    className="ghostPathItemText"
                                    title={path}
                                  >
                                    {path}
                                  </span>
                                  {isCurrentSelected && (
                                    <span className="ghostPathItemActiveBadge">
                                      <FontAwesomeIcon icon={faCheck} /> Ativa
                                    </span>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  className="ghostPathItemDeleteBtn"
                                  title={`Excluir "${path}" da lista`}
                                  onClick={() => handleDeleteSavedPath(path)}
                                >
                                  <FontAwesomeIcon icon={faTrashAlt} />
                                </button>
                              </div>
                            )
                          })
                        )}
                      </div>
                    </div>

                    <div
                      className="ghostPathsModalFooter"
                      style={{ borderTop: 'none', padding: '16px 0 0 0' }}
                    >
                      <div className="ghostPathsFooterLeftActions">
                        <button
                          type="button"
                          className="ghostPathsAddBtn"
                          onClick={handleAddInstallPath}
                        >
                          <FontAwesomeIcon icon={faPlus} />
                          <span>Adicionar Nova Pasta</span>
                        </button>
                        <button
                          type="button"
                          className="ghostPathsResetBtn"
                          title="Restaurar pastas padrão (C:\Ghost Games e D:\Jogos)"
                          onClick={handleResetSavedPaths}
                        >
                          <FontAwesomeIcon icon={faBroom} />
                          <span>Restaurar Padrões</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* ABA 2: LOJA DE DESTINO */}
                {settingsActiveTab === 'loja' && (
                  <div className="ghostSettingsTabPane">
                    <div className="ghostSettingsSectionHeader">
                      <h4>Loja Padrão para Jogos Baixados</h4>
                      <p>
                        Selecione a loja da sua biblioteca onde todo jogo
                        baixado ou instalado através do Buscar Jogos será
                        automaticamente adicionado.
                      </p>
                    </div>

                    <div className="ghostSettingsCardBox">
                      <label className="ghostSettingsLabel">
                        <FontAwesomeIcon icon={faStore} /> Salvar jogos baixados
                        automaticamente na loja:
                      </label>
                      <select
                        className="ghostSettingsSelect"
                        value={selectedDefaultStore}
                        onChange={(e) =>
                          handleSelectDefaultStore(e.target.value)
                        }
                      >
                        {customStoresList.length > 0 ? (
                          customStoresList.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.name}{' '}
                              {st.id.toLowerCase().includes('pirata')
                                ? '★ (Padrão Recomendado)'
                                : ''}
                            </option>
                          ))
                        ) : (
                          <option value="piratas">Piratas ★ (Padrão)</option>
                        )}
                      </select>

                      {storeSaveSuccess && (
                        <div className="ghostSettingsSuccessBadge">
                          <FontAwesomeIcon icon={faCheck} /> Loja padrão
                          configurada com sucesso! Novos downloads irão para
                          esta loja.
                        </div>
                      )}
                    </div>

                    <div
                      className="ghostSettingsCardBox"
                      style={{ marginTop: '16px' }}
                    >
                      <div className="ghostSettingsSyncHeader">
                        <span className="ghostSettingsSyncTitle">
                          <FontAwesomeIcon icon={faSyncAlt} /> Sincronização de
                          Jogos Existentes
                        </span>
                        <p>
                          Atribuir retroativamente todos os jogos já instalados
                          de fontes externas para a loja selecionada acima.
                        </p>
                      </div>
                      <button
                        type="button"
                        className="ghostSettingsActionBtn"
                        onClick={() => {
                          void syncPiratasStoreAssignments()
                          setStoreSaveSuccess(true)
                          setTimeout(() => setStoreSaveSuccess(false), 3000)
                        }}
                      >
                        <FontAwesomeIcon icon={faSyncAlt} />
                        <span>
                          Sincronizar Jogos Instalados com esta Loja Agora
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* ABA 3: TORBOX & ANKERGAMES */}
                {settingsActiveTab === 'integracoes' && (
                  <div className="ghostSettingsTabPane">
                    <div className="ghostSettingsSectionHeader">
                      <h4>Integrações de Download de Alta Velocidade</h4>
                      <p>
                        Configure sua conta oficial AnkerGames e a chave de API
                        do TorBox Debrid. Estas opções sincronizam diretamente
                        com as Configurações gerais do Ghost.
                      </p>
                    </div>

                    {integrationsNotice && (
                      <div className="ghostSettingsNotice">
                        {integrationsNotice}
                      </div>
                    )}

                    {/* CARD ANKERGAMES */}
                    <div className="ghostSettingsCardBox">
                      <div className="ghostIntegrationHeader">
                        <div className="ghostIntegrationTitle">
                          <img
                            src={ankerLogo}
                            alt="AnkerGames"
                            style={{
                              width: '22px',
                              height: '22px',
                              objectFit: 'contain'
                            }}
                          />
                          <span style={{ fontWeight: 700, fontSize: '15px' }}>
                            AnkerGames
                          </span>
                        </div>
                        <span
                          className={`ghostStatusPill ${integrationsState?.ankerConnected ? 'connected' : 'disconnected'}`}
                        >
                          <FontAwesomeIcon
                            icon={
                              integrationsState?.ankerConnected
                                ? faCheckCircle
                                : faTimes
                            }
                          />
                          <span>
                            {integrationsState?.ankerConnected
                              ? 'Conectado'
                              : 'Desconectado'}
                          </span>
                        </span>
                      </div>
                      <p
                        style={{
                          fontSize: '12px',
                          color: '#94a3b8',
                          margin: '8px 0 14px 0'
                        }}
                      >
                        {integrationsState?.ankerConnected
                          ? 'Conta conectada nesta sessão. O launcher acessa os torrents oficiais de alta velocidade.'
                          : 'Conecte sua conta pela janela oficial do AnkerGames para baixar torrents e links diretos.'}
                      </p>
                      <div className="ghostIntegrationActions">
                        <button
                          type="button"
                          className="ghostSettingsActionBtn"
                          disabled={integrationsBusy}
                          onClick={() =>
                            void handleIntegrationsAct({
                              type: 'connect-anker'
                            })
                          }
                        >
                          Conectar Conta AnkerGames
                        </button>
                        <button
                          type="button"
                          className="ghostSettingsActionBtn secondary"
                          disabled={
                            integrationsBusy ||
                            !integrationsState?.ankerConnected
                          }
                          onClick={() =>
                            void handleIntegrationsAct({
                              type: 'disconnect-anker'
                            })
                          }
                        >
                          Desconectar
                        </button>
                      </div>
                    </div>

                    {/* CARD TORBOX */}
                    <div
                      className="ghostSettingsCardBox"
                      style={{ marginTop: '16px' }}
                    >
                      <div className="ghostIntegrationHeader">
                        <div className="ghostIntegrationTitle">
                          <FontAwesomeIcon
                            icon={faBolt}
                            style={{ color: '#00ffff', fontSize: '18px' }}
                          />
                          <span style={{ fontWeight: 700, fontSize: '15px' }}>
                            TorBox Debrid
                          </span>
                        </div>
                        <span
                          className={`ghostStatusPill ${integrationsState?.torboxConfigured ? 'connected' : 'disconnected'}`}
                        >
                          <FontAwesomeIcon
                            icon={
                              integrationsState?.torboxConfigured
                                ? faCheckCircle
                                : faTimes
                            }
                          />
                          <span>
                            {integrationsState?.torboxConfigured
                              ? 'Configurado'
                              : 'Não Configurado'}
                          </span>
                        </span>
                      </div>
                      <p
                        style={{
                          fontSize: '12px',
                          color: '#94a3b8',
                          margin: '8px 0 14px 0'
                        }}
                      >
                        {integrationsState?.torboxConfigured
                          ? 'Chave salva com proteção do sistema. Torrents e magnets são convertidos em downloads diretos de altíssima velocidade.'
                          : 'Informe sua chave de API pessoal do TorBox para desbloquear downloads ultra rápidos sem necessidade de seeders locais.'}
                      </p>

                      <div className="ghostTorboxInputGroup">
                        <div className="ghostTorboxFieldWrapper">
                          <input
                            type={showTorboxKey ? 'text' : 'password'}
                            id="torbox-api-key-modal"
                            autoComplete="off"
                            placeholder="Insira sua chave de API do TorBox..."
                            value={torboxKey}
                            disabled={integrationsBusy}
                            onChange={(e) => setTorboxKey(e.target.value)}
                            className="ghostTorboxInput"
                          />
                          <button
                            type="button"
                            className="ghostTorboxToggleBtn"
                            onClick={() => setShowTorboxKey(!showTorboxKey)}
                            title={
                              showTorboxKey ? 'Ocultar chave' : 'Mostrar chave'
                            }
                          >
                            <FontAwesomeIcon
                              icon={showTorboxKey ? faEyeSlash : faEye}
                            />
                          </button>
                        </div>

                        <div className="ghostIntegrationActions">
                          <button
                            type="button"
                            className="ghostSettingsActionBtn"
                            disabled={integrationsBusy || !torboxKey.trim()}
                            onClick={() =>
                              void handleIntegrationsAct({
                                type: 'save-torbox',
                                apiKey: torboxKey
                              })
                            }
                          >
                            Salvar e Testar
                          </button>
                          <button
                            type="button"
                            className="ghostSettingsActionBtn secondary"
                            disabled={
                              integrationsBusy ||
                              !integrationsState?.torboxConfigured
                            }
                            onClick={() =>
                              void handleIntegrationsAct({
                                type: 'test-torbox'
                              })
                            }
                          >
                            Testar Conexão
                          </button>
                          <button
                            type="button"
                            className="ghostSettingsActionBtn secondary"
                            disabled={
                              integrationsBusy ||
                              !integrationsState?.torboxConfigured
                            }
                            onClick={() =>
                              void handleIntegrationsAct({
                                type: 'disconnect-torbox'
                              })
                            }
                          >
                            Desconectar
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* ABA 4: JOGOS INSTALADOS */}
                {/* ABA RECOMP: as mesmas configurações do segmento Recomp (pastas, ROMs, atualização) */}
                {settingsActiveTab === 'recomp' && recompState && (
                  <div className="ghostSettingsTabPane recompSettingsTab">
                    {/* Pastas de instalação dos recomps: salvas + HDs detectados (lixeira esconde o HD da lista). */}
                    <div className="ghostPathsListSection recompPathsManager">
                      <div className="ghostPathsListHeader">
                        <span className="ghostPathsListTitle">
                          Pastas de Instalação dos Recomps
                          <span className="ghostPathsListCountBadge">
                            {recompDestinationPaths.length}
                          </span>
                        </span>
                        <span className="ghostPathsListHint">
                          Em cada HD o recomp vai para Alazter Games\Recomps
                          (usa a que já existe)
                        </span>
                      </div>
                      <div className="ghostPathsListContainer">
                        {recompDestinationPaths.map((path) => {
                          const letter = path.slice(0, 2).toUpperCase()
                          const isConfigured =
                            path.toLowerCase() ===
                            recompConfiguredRoot.trim().toLowerCase()
                          const isSaved = recompPaths.some(
                            (item) => item.toLowerCase() === path.toLowerCase()
                          )
                          const isActive =
                            (recompTargetPath || recompConfiguredRoot)
                              .trim()
                              .toLowerCase() === path.toLowerCase()
                          return (
                            <div className="ghostPathItemRow" key={path}>
                              <div className="ghostPathItemInfo">
                                <span className="ghostPathItemIcon">
                                  <FontAwesomeIcon
                                    icon={isSaved ? faFolder : faHardDrive}
                                  />
                                </span>
                                <span
                                  className="ghostPathItemText"
                                  title={path}
                                >
                                  {recompDriveLabels[path]
                                    ? `${recompDriveLabels[path]} · `
                                    : ''}
                                  {path}
                                </span>
                                {isConfigured && (
                                  <span
                                    className="ghostPathItemActiveBadge"
                                    title="Pasta de recomps definida na configuração abaixo"
                                  >
                                    Configuração
                                  </span>
                                )}
                                {!isSaved && !isConfigured && (
                                  <span
                                    className="ghostPathItemActiveBadge"
                                    title="HD detectado automaticamente pelo Ghost"
                                  >
                                    Detectado
                                  </span>
                                )}
                                {isActive && (
                                  <span
                                    className="ghostPathItemActiveBadge"
                                    title="HD padrão: os próximos recomps vão para cá até você escolher outro no seletor"
                                  >
                                    <FontAwesomeIcon icon={faCheck} /> Padrão
                                  </span>
                                )}
                              </div>
                              {!isConfigured && (
                                <button
                                  type="button"
                                  className="ghostPathItemDeleteBtn"
                                  title={
                                    isSaved
                                      ? `Excluir "${path}" da lista (não apaga nada no disco)`
                                      : `Esconder o HD ${letter} da lista (não apaga nada no disco)`
                                  }
                                  onClick={() => {
                                    if (isSaved)
                                      saveRecompPaths(
                                        recompPaths.filter(
                                          (item) =>
                                            item.toLowerCase() !==
                                            path.toLowerCase()
                                        )
                                      )
                                    else
                                      saveRecompHiddenDrives([
                                        ...recompHiddenDrives,
                                        letter
                                      ])
                                    if (isActive) handleSelectRecompTarget('')
                                  }}
                                >
                                  <FontAwesomeIcon icon={faTrashAlt} />
                                </button>
                              )}
                            </div>
                          )
                        })}
                      </div>
                      <div className="ghostPathsFooterLeftActions">
                        <button
                          type="button"
                          className="ghostPathsAddBtn"
                          title="Escolher uma pasta/HD para instalar recomps"
                          onClick={() => void handleAddRecompTarget()}
                        >
                          <FontAwesomeIcon icon={faPlus} />
                          <span>Adicionar Nova Pasta</span>
                        </button>
                        <button
                          type="button"
                          className="ghostPathsResetBtn"
                          title="Voltar a mostrar todos os HDs detectados e limpar as pastas salvas dos recomps"
                          onClick={() => {
                            saveRecompPaths([])
                            saveRecompHiddenDrives([])
                          }}
                        >
                          <FontAwesomeIcon icon={faBroom} />
                          <span>Restaurar Padrões</span>
                        </button>
                      </div>
                    </div>
                    <SetupView
                      key={`${recompState.settings.installDirectory}|${recompState.settings.romsDirectory}|${recompState.settings.autoUpdate}|${recompState.settings.prodKeys || ''}|${recompState.settings.switchFirmware || ''}`}
                      state={recompState}
                      onDone={(next) => setRecompState(next)}
                    />
                    <div className="recompSettingsCatalog">
                      <span>
                        Catálogo do RecompLauncher:{' '}
                        {recompState.catalogCheckedAt
                          ? `conferido em ${new Date(recompState.catalogCheckedAt).toLocaleString('pt-BR')}`
                          : 'ainda não baixado'}
                        {recompState.catalogUpdatedAt
                          ? ` · publicado em ${new Date(recompState.catalogUpdatedAt).toLocaleString('pt-BR')}`
                          : ''}
                      </span>
                      {(recompState.catalogError ||
                        recompState.catalogWarning) && (
                        <span className="recompError">
                          {recompState.catalogError ||
                            recompState.catalogWarning}
                        </span>
                      )}
                      <div className="recompSettingsCatalogActions">
                        <button
                          type="button"
                          className="recompGhostBtn"
                          onClick={() =>
                            void window.api
                              .recompRefreshCatalog()
                              .then((next) => next && setRecompState(next))
                              .catch(() => undefined)
                          }
                        >
                          <FontAwesomeIcon icon={faSyncAlt} /> Atualizar o
                          catálogo agora
                        </button>
                        <button
                          type="button"
                          className="recompGhostBtn"
                          onClick={() =>
                            void Promise.resolve(window.api.recompRescanRoms())
                              .then((next) => next && setRecompState(next))
                              .catch(() => undefined)
                          }
                        >
                          <FontAwesomeIcon icon={faSearch} /> Ler a pasta de
                          ROMs de novo
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {settingsActiveTab === 'instalados' && (
                  <div className="ghostSettingsTabPane">
                    <div className="ghostSettingsSectionHeader">
                      <h4>
                        Jogos Externos Instalados ({state.installations.length})
                      </h4>
                      <p>
                        Monitore suas instalações externas ativas. Você pode
                        remover jogos desta lista individualmente a qualquer
                        momento através do botão de lixeira.
                      </p>
                    </div>

                    <div className="ghostInstListContainer">
                      {state.installations.length === 0 ? (
                        <div className="ghostPathsEmptyState">
                          <FontAwesomeIcon icon={faGamepad} />
                          <p>
                            Nenhum jogo externo instalado encontrado na lista.
                          </p>
                        </div>
                      ) : (
                        state.installations.map((inst) => (
                          <div className="ghostInstItemCard" key={inst.id}>
                            <div className="ghostInstCardHeader">
                              <div className="ghostInstInfoLeft">
                                <span className="ghostInstProviderIcon">
                                  {renderProviderIcon(
                                    inst.game.providerId,
                                    inst.game.providerName,
                                    undefined,
                                    20
                                  )}
                                </span>
                                <div className="ghostInstTitles">
                                  <h4>{inst.game.title}</h4>
                                  <div className="ghostInstBadges">
                                    <span className="ghostInstBadgeStore">
                                      {inst.game.providerName}
                                    </span>
                                    {inst.game.version && (
                                      <span className="ghostInstBadgeVer">
                                        v{inst.game.version}
                                      </span>
                                    )}
                                    <span className="ghostInstBadgeShield">
                                      <FontAwesomeIcon icon={faShieldAlt} />{' '}
                                      GhostShield
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                className="ghostInstDeleteBtn"
                                title="Remover este jogo da lista de jogos instalados"
                                onClick={() =>
                                  handleRemoveInstallation(
                                    inst.id,
                                    inst.game.title
                                  )
                                }
                              >
                                <FontAwesomeIcon icon={faTrashAlt} />
                                <span>Remover da Lista</span>
                              </button>
                            </div>

                            <div className="ghostInstPathsGrid">
                              <div className="ghostInstPathRow">
                                <span className="pathLabel">
                                  <FontAwesomeIcon icon={faFolder} /> Pasta de
                                  Instalação:
                                </span>
                                <span
                                  className="pathValue"
                                  title={inst.directory}
                                >
                                  {inst.directory || 'Não identificada'}
                                </span>
                              </div>
                              <div className="ghostInstPathRow">
                                <span className="pathLabel">
                                  <FontAwesomeIcon icon={faShieldAlt} /> Saves
                                  Protegidos:
                                </span>
                                <span
                                  className="pathValue"
                                  title={inst.savePath}
                                >
                                  {inst.savePath || 'Automático GhostShield'}
                                </span>
                              </div>
                            </div>

                            <div className="ghostInstActionsBar">
                              <button
                                type="button"
                                className="ghostInstActionBtn"
                                disabled={busy}
                                onClick={() =>
                                  void action({
                                    type: 'check-update',
                                    installationId: inst.id
                                  })
                                }
                              >
                                <FontAwesomeIcon icon={faSyncAlt} /> Verificar
                                Atualização
                              </button>
                              <button
                                type="button"
                                className="ghostInstActionBtn"
                                disabled={busy}
                                onClick={() =>
                                  void action({
                                    type: 'configure-saves',
                                    installationId: inst.id
                                  })
                                }
                              >
                                <FontAwesomeIcon icon={faFolderOpen} />{' '}
                                Configurar Saves
                              </button>
                              <button
                                type="button"
                                className="ghostInstActionBtn"
                                disabled={busy || !inst.savePath}
                                onClick={() =>
                                  void action({
                                    type: 'backup',
                                    installationId: inst.id
                                  })
                                }
                              >
                                <FontAwesomeIcon icon={faDownload} /> Fazer
                                Backup
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* RODAPÉ DO MODAL */}
              <div className="ghostPathsModalFooter">
                <div style={{ fontSize: '12px', color: '#64748b' }}>
                  Ghost Games Launcher · Configurações Globais de Downloads
                </div>
                <button
                  type="button"
                  className="ghostPathsCloseActionBtn"
                  onClick={() => setShowSettingsModal(false)}
                >
                  <FontAwesomeIcon icon={faCheck} />
                  <span>Concluído</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
