import { join } from 'path'
import { GlobalConfig } from '../config'
import { userDataPath } from '../constants/paths'
import { configStore } from '../constants/key_value_stores'
import { logError, logInfo, LogPrefix } from '../logger'
import { PreferencesBackupStore } from './preferencesBackupStore'

export const preferencesBackupStore = new PreferencesBackupStore(
  join(userDataPath, 'store', 'preferences-backup'),
  (message) => logError(message, LogPrefix.Backend)
)

/**
 * Tira a cópia das preferências de dentro das configurações, onde as versões
 * anteriores a guardavam, e a leva para o preferencesBackupStore.
 *
 * Roda em toda abertura, e não uma vez só: se uma versão antiga do Ghost for
 * aberta de novo, ela volta a gravar no lugar antigo, e essa cópia é a mais
 * recente. O lugar antigo só é limpo depois de conferir o que foi gravado.
 */
export function migratePreferencesBackup(
  store: PreferencesBackupStore = preferencesBackupStore
): void {
  try {
    const globalSettings = GlobalConfig.get().getSettings()
    const storedSettings = configStore.get_nodefault('settings')
    const legacy =
      storedSettings?.localStorageBackup ?? globalSettings.localStorageBackup

    if (legacy && typeof legacy === 'object') {
      const snapshot = Object.fromEntries(
        Object.entries(legacy).filter(([, value]) => typeof value === 'string')
      )
      store.write(snapshot)
      const saved = store.read() ?? {}
      for (const [key, value] of Object.entries(snapshot)) {
        if (saved[key] !== value) throw new Error(`"${key}" was not saved`)
      }
      logInfo(
        `Moved the preferences backup (${Object.keys(snapshot).length} keys) out of the settings files`,
        LogPrefix.Backend
      )
    }

    if (storedSettings && 'localStorageBackup' in storedSettings) {
      const { localStorageBackup: _moved, ...settings } = storedSettings
      configStore.set('settings', settings)
    }
    if ('localStorageBackup' in globalSettings) {
      delete globalSettings.localStorageBackup
      GlobalConfig.get().flush()
    }
  } catch (error) {
    // A cópia antiga continua onde estava; tenta de novo na próxima abertura.
    logError(
      ['Failed to move the preferences backup out of the settings:', error],
      LogPrefix.Backend
    )
  }
}
