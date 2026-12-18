import { addHandler } from 'backend/ipc'
import { RecompManager } from './manager'

export function registerRecompIPC() {
  const manager = RecompManager.get()
  manager.init()
  addHandler('recompGetState', () => manager.getState())
  addHandler('recompList', (_event, query) => manager.list(query || {}))
  addHandler('recompSaveSettings', (_event, settings) =>
    manager.saveSettings(settings || {})
  )
  addHandler('recompPickFolder', (_event, kind, current) =>
    manager.pickFolder(
      kind === 'roms' || kind === 'keys' || kind === 'firmware'
        ? kind
        : 'install',
      typeof current === 'string' ? current : undefined
    )
  )
  addHandler('recompSwitchFilesStatus', (_event, draft) =>
    manager.switchFilesStatus(draft || undefined)
  )
  addHandler('recompRefreshCatalog', () => manager.refreshCatalog())
  addHandler('recompRescanRoms', () => {
    manager.rescanRoms()
    return manager.getState()
  })
  addHandler(
    'recompCheckUpdates',
    async (_event, options?: { install?: boolean }) => {
      await manager.checkForUpdates(true, options?.install !== false)
      return manager.getState()
    }
  )
  addHandler('recompPendingUpdates', () => manager.pendingUpdates())
  addHandler('recompCheckUpstream', () => manager.checkUpstream())
  addHandler('recompSyncUpstream', () => manager.syncUpstream())
  addHandler('recompInstall', (_event, id, chosenFolder) =>
    manager.install(id, chosenFolder)
  )
  addHandler('recompInstallRoot', (_event, chosenFolder) =>
    manager.installRootFor(chosenFolder)
  )
  addHandler('recompMoveRoot', (_event, chosenFolder) =>
    manager.moveRootFor(chosenFolder)
  )
  addHandler('recompMigrate', (_event, toId, fromId) =>
    manager.migrate(toId, fromId)
  )
  addHandler('recompQueueManual', (_event, id, chosenFolder) =>
    manager.queueManual(id, chosenFolder)
  )
  addHandler('recompRemoveManual', (_event, id) => manager.removeManual(id))
  addHandler('recompStartManual', (_event, id) => manager.startManual(id))
  addHandler('recompReapply', (_event, id) => manager.reapply(id))
  addHandler('recompCancel', (_event, id) => manager.cancel(id))
  addHandler('recompDismissJob', (_event, id) => manager.dismissJob(id))
  addHandler('recompInstallAnyway', (_event, id) => manager.installAnyway(id))
  addHandler('recompExtras', (_event, id) => manager.extras(id))
  addHandler('recompContentPreview', (_event, id) => manager.contentPreview(id))
  addHandler('recompInstallMod', (_event, id, source, folderIndex) =>
    manager.installMod(id, source, folderIndex)
  )
  addHandler('recompUninstall', (_event, id, confirmed) =>
    manager.uninstall(id, confirmed === true)
  )
  addHandler('recompReinstall', (_event, id) => manager.reinstall(id))
  addHandler('recompSetRom', (_event, id, path) =>
    manager.setManualRom(id, path)
  )
  addHandler('recompClearRom', (_event, id) => manager.clearRom(id))
  addHandler('recompSetInput', (_event, id, inputId, options) =>
    manager.setManualInput(id, inputId, options || {})
  )
  addHandler('recompFeedback', (_event, id) => manager.feedback(id))
  addHandler('recompJobReport', (_event, id) => manager.jobReport(id))
  addHandler('recompVersionInfo', (_event, id) => manager.versionInfo(id))
  addHandler(
    'recompLauncherPath',
    async (_event, id) => (await manager.launcherOf(id)) || null
  )
  addHandler('recompOpenLauncher', (_event, id) => manager.openLauncher(id))
  addHandler('recompExportJobReport', (_event, id) =>
    manager.exportJobReport(id)
  )
}
