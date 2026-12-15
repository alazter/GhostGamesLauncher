export interface WiiuDownloaderAddonState {
  enabled: boolean
  automatic: boolean
  busy?: boolean
  /** Versão sincronizada localmente (ex.: "v3.2") */
  installed?: string
  /** Última release publicada no GitHub oficial Xpl0itU/WiiUDownloader */
  latest?: string
  publishedAt?: string
  releaseUrl?: string
  /** Versão anterior registrada para restauração */
  previous?: string
  /** Estatísticas da biblioteca de títulos Wii U */
  totalTitles: number
  gamesCount: number
  updatesCount: number
  dlcCount: number
  demosCount: number
  catalogSyncedAt?: string
  checkedAt?: string
  updateAvailable: boolean
  message?: string
  error?: string
}

export type WiiuDownloaderAddonAction =
  | { type: 'check' }
  | { type: 'sync' }
  | { type: 'toggle'; enabled: boolean }
  | { type: 'automatic'; enabled: boolean }
  | { type: 'restore-previous' }
