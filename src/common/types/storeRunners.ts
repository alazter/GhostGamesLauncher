export type StoreRunnerId = 'gogdl' | 'legendary' | 'nile' | 'comet'

export type StoreRunnerBinarySource = 'bundled' | 'managed' | 'custom'

export interface StoreRunnerStatus {
  id: StoreRunnerId
  name: string
  storeLabel: string
  repository: string
  description: string
  bundledVersion: string
  installedVersion: string
  source: StoreRunnerBinarySource
  activePath: string
  previousVersion?: string
  latestVersion?: string
  latestMajorBlocked?: string
  publishedAt?: string
  releaseUrl?: string
  updateAvailable: boolean
  busy?: boolean
  message?: string
  checkedAt?: string
}

export interface StoreRunnersState {
  automatic: boolean
  checkedAt?: string
  runners: StoreRunnerStatus[]
}

export type StoreRunnerAction =
  | { type: 'check'; id?: StoreRunnerId }
  | { type: 'update'; id?: StoreRunnerId }
  | { type: 'rollback'; id: StoreRunnerId }
  | { type: 'set-automatic'; automatic: boolean }
