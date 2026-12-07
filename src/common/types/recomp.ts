/**
 * Recomps (ports nativos de jogos de console) vindos do catálogo público do
 * RecompLauncher (https://github.com/elripalda/RecompLauncher, GPL-3.0).
 * O Ghost lê só o catálogo; download, ROM e instalação seguem as pastas
 * definidas pelo usuário no Ghost.
 */

export type RecompRomHow = 'flag' | 'folder' | 'self' | 'args' | 'none'

export interface RecompEntry {
  id: string
  name: string
  /** Jogo original (ex.: The Legend of Zelda: Majora's Mask). */
  game: string
  origin: string
  originName: string
  repo: string
  tag: string
  version: string
  releasedAt?: string
  size?: string
  blurb?: string
  needs?: string
  author?: string
  license?: string
  cover?: string
  hero?: string
  icon?: string
  logo?: string
  stars?: number
  downloads?: number
  tags?: string[]
  /** Nome do arquivo Windows desta tag, quando o catálogo já o conhece. */
  assetName?: string
  /** Padrão do arquivo Windows (ex.: Zelda64Recompiled-*-Windows.zip). */
  assetPattern?: string
  sha256?: string
  /** Como o recomp recebe a ROM. */
  romHow: RecompRomHow
  romFlag?: string
  romFolder?: string
  romName?: string
  romLabel?: string
  romExtensions: string[]
  romAcceptsFolder: boolean
  romIds?: string[]
  romDumps?: Array<{ name?: string; size?: number; crc32?: string }>
  /** Programas candidatos dentro da pasta do recomp (o primeiro que existir). */
  programs: string[]
  args: string[]
  env: Record<string, string>
  prepare?: {
    programs: string[]
    args: string[]
    env: Record<string, string>
    label?: string
    done?: string[]
  }
  /** Outros arquivos obrigatórios (chaves, discos extras...) que o Ghost não preenche sozinho. */
  extraInputs: string[]
  supported: boolean
  unsupportedReason?: string
}

export interface RecompRomMatch {
  path: string
  /** size+crc32 de um dump conhecido, ID do cabeçalho, nome do arquivo ou escolha manual. */
  method: 'dump' | 'header' | 'name' | 'manual'
  confidence: number
}

export interface RecompInstalled {
  id: string
  appName: string
  directory: string
  tag: string
  version: string
  executable: string
  rom?: string
  installedAt: string
  updatedAt?: string
  prepared?: boolean
}

export type RecompJobStatus =
  | 'queued'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'preparing'
  | 'done'
  | 'error'

export interface RecompJob {
  id: string
  title: string
  status: RecompJobStatus
  update: boolean
  bytes: number
  total: number
  message?: string
  error?: string
}

export interface RecompSettings {
  installDirectory: string
  romsDirectory: string
  autoUpdate: boolean
  /** Associações manuais de ROM por recomp. */
  manualRoms: Record<string, string>
}

export interface RecompState {
  configured: boolean
  settings: RecompSettings
  catalogUpdatedAt?: string
  catalogCheckedAt?: string
  catalogError?: string
  installed: Record<string, RecompInstalled>
  jobs: Record<string, RecompJob>
  origins: Array<{ id: string; name: string; count: number }>
}

export interface RecompListItem extends RecompEntry {
  rom?: RecompRomMatch
  installed?: RecompInstalled
  updateAvailable: boolean
}

export interface RecompListQuery {
  query?: string
  origin?: string
  onlyWithRom?: boolean
  onlyInstalled?: boolean
  page?: number
  pageSize?: number
}

export interface RecompListResult {
  items: RecompListItem[]
  total: number
  page: number
  pageSize: number
}
