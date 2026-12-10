import {
  closeSync,
  createWriteStream,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync
} from 'graceful-fs'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { userDataPath } from '../constants/paths'
import {
  extractZipFolder,
  isSafeBackupId,
  looksLikeZip,
  readZipText,
  savesDirectory,
  snapshotEntries,
  type SaveSnapshot
} from './saveArchive'
import { bufferEntry, zipChunks, type ZipEntry } from './zipStream'
import { isKnownPack, packEntries } from './filePacks'
import type { OpenedBackup } from './cloudBackup'

/**
 * Backup em arquivo local: um .zip único com backup.json e a pasta
 * saves/<snapshot>/ de cada jogo, sem limite de tamanho. Abre no Windows,
 * 7-Zip e WinRAR.
 */
export async function writeLocalBackup(filePath: string, backupData: any) {
  const entries: ZipEntry[] = [
    bufferEntry('backup.json', Buffer.from(JSON.stringify(backupData), 'utf8'))
  ]
  const saves: SaveSnapshot[] = Array.isArray(backupData?.externalGames?.saves)
    ? backupData.externalGames.saves
    : []
  const backupsDir = savesDirectory(userDataPath)
  for (const snapshot of saves) {
    if (!isSafeBackupId(snapshot?.backupId)) continue
    entries.push(
      ...(await snapshotEntries(
        backupsDir,
        snapshot,
        `saves/${snapshot.backupId}/`
      ))
    )
  }
  for (const pack of Array.isArray(backupData?.filePacks)
    ? backupData.filePacks
    : [])
    if (isKnownPack(pack))
      entries.push(...(await packEntries(pack, `files/${pack.id}/`)))
  // Grava num temporário e só troca no fim: um backup interrompido não
  // sobrescreve o arquivo bom que já estava lá.
  const temporary = `${filePath}.part`
  try {
    await pipeline(
      Readable.from(zipChunks(entries)),
      createWriteStream(temporary)
    )
    renameSync(temporary, filePath)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}

/** Abre um backup local: .zip atual ou JSON antigo. */
export async function openLocalBackup(filePath: string): Promise<OpenedBackup> {
  const head = Buffer.alloc(4)
  const handle = openSync(filePath, 'r')
  try {
    readSync(handle, head, 0, 4, 0)
  } finally {
    closeSync(handle)
  }
  if (looksLikeZip(head)) {
    const text = await readZipText(filePath, 'backup.json')
    return {
      backupData: JSON.parse(text.replace(/^\uFEFF/, '')),
      restoreSave: (backupId, target) =>
        extractZipFolder(filePath, `saves/${backupId}/`, target),
      restorePack: (pack, target, skip) =>
        extractZipFolder(filePath, `files/${pack.id}/`, target, skip),
      close: () => undefined
    }
  }
  return {
    backupData: JSON.parse(
      readFileSync(filePath, 'utf8')
        .replace(/^\uFEFF/, '')
        .trim()
    ),
    close: () => undefined
  }
}
