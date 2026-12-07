import { addHandler } from 'backend/ipc'
import { RecompManager } from './manager'

export function registerRecompIPC() {
  const manager = RecompManager.get()
  manager.init()
  addHandler('recompGetState', () => manager.getState())
  addHandler('recompList', (_event, query) => manager.list(query || {}))
  addHandler('recompSaveSettings', (_event, settings) => manager.saveSettings(settings || {}))
  addHandler('recompPickFolder', (_event, kind) => manager.pickFolder(kind === 'roms' ? 'roms' : 'install'))
  addHandler('recompRefreshCatalog', () => manager.refreshCatalog())
  addHandler('recompRescanRoms', () => {
    manager.rescanRoms()
    return manager.getState()
  })
  addHandler('recompCheckUpdates', async () => {
    await manager.checkForUpdates(true)
    return manager.getState()
  })
  addHandler('recompInstall', (_event, id) => manager.install(id))
  addHandler('recompReapply', (_event, id) => manager.reapply(id))
  addHandler('recompCancel', (_event, id) => manager.cancel(id))
  addHandler('recompDismissJob', (_event, id) => manager.dismissJob(id))
  addHandler('recompUninstall', (_event, id) => manager.uninstall(id))
  addHandler('recompSetRom', (_event, id, path) => manager.setManualRom(id, path))
}
