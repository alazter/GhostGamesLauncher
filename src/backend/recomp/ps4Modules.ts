/**
 * Módulos do sistema do PS4 (sys_modules, arquivos .sprx) que alguns recomps de PS4 pedem (RyGT/GT7...). O Ghost
 * usa a pasta escolhida nas Pastas do Recomp ou acha a do shadPS4 (RetroBat ou AppData), só lendo. Sem varrer disco:
 * confere poucos caminhos conhecidos.
 */
import { existsSync, readdirSync, statSync } from 'graceful-fs'
import { dirname, join } from 'path'

/** A entrada do recomp é a pasta de módulos do PS4? */
export const wantsPs4Modules = (label?: string) =>
  /\b(system modules?|sys_?modules|sce_module|\.sprx)\b/i.test(label || '')

/** Quantos módulos (.sprx) a pasta tem; 0 se não for pasta de módulos. */
export function ps4ModuleCount(folder?: string): number {
  if (!folder || !existsSync(folder)) return 0
  try {
    if (!statSync(folder).isDirectory()) return 0
    return readdirSync(folder).filter((name) => /\.sprx$/i.test(name)).length
  } catch {
    return 0
  }
}

/** Lugares onde o shadPS4 guarda os módulos, a partir da pasta de ROMs (RetroBat) e do AppData. */
export function ps4ModuleCandidates(
  romsDirectory?: string,
  appData = process.env.APPDATA
): string[] {
  const list: string[] = []
  if (romsDirectory) {
    const retrobat = dirname(romsDirectory)
    for (const emulator of ['shadps4', 'shadPS4'])
      list.push(
        join(retrobat, 'emulators', emulator, 'user', 'sys_modules'),
        join(retrobat, 'emulators', emulator, 'sys_modules')
      )
  }
  if (appData) list.push(join(appData, 'shadPS4', 'sys_modules'))
  return list
}

/** A pasta escolhida (se tiver .sprx) ou a primeira pasta conhecida com módulos. */
export function findPs4Modules(
  preferred?: string,
  romsDirectory?: string
): string | undefined {
  if (preferred && ps4ModuleCount(preferred)) return preferred
  return ps4ModuleCandidates(romsDirectory).find((folder) =>
    ps4ModuleCount(folder)
  )
}
