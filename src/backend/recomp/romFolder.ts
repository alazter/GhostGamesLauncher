/**
 * ROM que é uma PASTA de jogo extraído (PS4: a pasta com eboot.bin e sce_sys) e chega dentro de um .zip/.7z.
 * O Ghost extrai o pacote mantendo as subpastas, acha a pasta do jogo pelo arquivo que o recomp confere
 * (`check.file` do recomplauncher.json) e as pastas que vêm junto no mesmo pacote (módulos do sistema e fontes),
 * para o recomp receber tudo sem o usuário escolher nada.
 *
 * Versões antigas do Ghost achatavam o pacote numa pasta só (perdendo sce_sys, sce_module, Modules...).
 * `restoreRomLayout` refaz as pastas a partir da lista do próprio pacote, movendo os arquivos já extraídos
 * (sem copiar nem reextrair os gigabytes do jogo) e extraindo de novo só os poucos que o achatamento sobrescreveu.
 */
import { existsSync } from 'graceful-fs'
import { mkdir, readdir, rename, rm, stat } from 'fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'path'
import { archiveCommand, listArchive } from 'backend/plugins/archiveReader'
import type { RecompEntry } from 'common/types/recomp'

/** Arquivo que marca a pasta do jogo: o do recomplauncher.json, ou o eboot.bin de PS4/PS5 em catálogos antigos. */
export function romFolderCheckFile(
  entry: Pick<RecompEntry, 'romCheckFile' | 'romAcceptsFolder' | 'origin'>
): string | undefined {
  if (!entry.romAcceptsFolder) return undefined
  if (entry.romCheckFile) return entry.romCheckFile
  return /^ps[45]$/i.test(entry.origin || '') ? 'eboot.bin' : undefined
}

/** Pasta de jogo de PS4/PS5 também tem sce_sys (param.sfo); vale como desempate e para o texto do card. */
const hasSceSys = async (folder: string) =>
  existsSync(join(folder, 'sce_sys', 'param.sfo')) ||
  existsSync(join(folder, 'sce_sys'))

async function directories(folder: string): Promise<string[]> {
  const list = await readdir(folder, { withFileTypes: true }).catch(() => [])
  return list
    .filter((item) => item.isDirectory())
    .map((item) => join(folder, item.name))
}

async function hasFile(folder: string, name: string): Promise<boolean> {
  const wanted = name.toLowerCase()
  const list = await readdir(folder, { withFileTypes: true }).catch(() => [])
  return list.some(
    (item) => item.isFile() && item.name.toLowerCase() === wanted
  )
}

/**
 * A pasta do jogo dentro do que foi extraído: a mais rasa com o arquivo conferido (e, havendo mais de uma,
 * a que tem sce_sys). Procura até 6 níveis, em largura.
 */
export async function findRomGameFolder(
  root: string,
  checkFile: string
): Promise<string | undefined> {
  let level = [root]
  for (let depth = 0; depth <= 6 && level.length; depth++) {
    const found: string[] = []
    for (const folder of level)
      if (await hasFile(folder, checkFile)) found.push(folder)
    if (found.length) {
      for (const folder of found) if (await hasSceSys(folder)) return folder
      return found[0]
    }
    const next: string[] = []
    for (const folder of level) next.push(...(await directories(folder)))
    level = next
  }
  return undefined
}

export interface RomCompanions {
  /** Pasta com os módulos do sistema (.sprx/.prx) que veio no pacote do jogo. */
  modules?: string
  /** Pasta das fontes do sistema (a que tem font e font2). */
  fonts?: string
}

const MODULE = /\.s?prx$/i

/** Quantos módulos do sistema (.sprx/.prx) a pasta tem. */
export async function moduleCount(folder?: string): Promise<number> {
  if (!folder) return 0
  const list = await readdir(folder, { withFileTypes: true }).catch(() => [])
  return list.filter((item) => item.isFile() && MODULE.test(item.name)).length
}

/** A pasta é a de fontes do sistema (tem a subpasta font ou font2)? */
export async function isFontsFolder(folder?: string): Promise<boolean> {
  if (!folder) return false
  const names = (await directories(folder)).map((path) =>
    basename(path).toLowerCase()
  )
  return names.includes('font') || names.includes('font2')
}

const within = (parent: string, child: string) => {
  const path = relative(resolve(parent), resolve(child))
  return !path || (!path.startsWith('..') && !path.startsWith(sep))
}

/**
 * Módulos e fontes que vieram no mesmo pacote do jogo (ex.: "Gran Turismo 7/Modules" e "Gran Turismo 7/Fonts").
 * A pasta sce_module de dentro do jogo não conta: é do próprio jogo, não do sistema.
 */
export async function findRomCompanions(
  root: string,
  gameFolder: string
): Promise<RomCompanions> {
  const result: RomCompanions = {}
  let level = [root]
  for (let depth = 0; depth <= 4 && level.length; depth++) {
    const next: string[] = []
    for (const folder of level) {
      if (within(gameFolder, folder)) continue
      if (!result.fonts && (await isFontsFolder(folder))) result.fonts = folder
      else if (
        !result.modules &&
        /module/i.test(basename(folder)) &&
        (await moduleCount(folder)) >= 3
      )
        result.modules = folder
      next.push(...(await directories(folder)))
    }
    level = next
  }
  return result
}

/**
 * A pasta foi achatada por uma versão antiga do Ghost? (arquivo do jogo solto na raiz e nenhuma subpasta.)
 */
export async function isFlattenedRom(
  folder: string,
  checkFile: string
): Promise<boolean> {
  return (
    (await hasFile(folder, checkFile)) &&
    !(await directories(folder)).length &&
    !(await hasSceSys(folder))
  )
}

/**
 * Refaz as subpastas de um pacote que foi extraído achatado. Cada arquivo do pacote volta ao seu caminho: o
 * arquivo solto de mesmo nome e mesmo tamanho é MOVIDO (mesmo disco, instantâneo); o que não está lá (nomes
 * repetidos que se sobrescreveram) é extraído de novo do pacote, só ele.
 */
export async function restoreRomLayout(
  folder: string,
  archive: string,
  progress?: (message: string) => void
): Promise<{ moved: number; extracted: number }> {
  const { tool, entries } = await listArchive(archive)
  const names = entries.map((entry) => entry.name.replace(/\/+$/, ''))
  const isFolder = new Set<string>()
  for (const name of names) {
    const parts = name.split('/')
    for (let i = 1; i < parts.length; i++)
      isFolder.add(parts.slice(0, i).join('/').toLowerCase())
  }
  const files = entries
    .map((entry, index) => ({ name: names[index], size: entry.size }))
    .filter((entry) => entry.name && !isFolder.has(entry.name.toLowerCase()))
  // Mesmo nome e mesmo tamanho em dois lugares: não dá para saber qual sobrou solto; esses voltam do pacote.
  const twins = new Map<string, number>()
  const twinKey = (entry: { name: string; size: number }) =>
    `${basename(entry.name).toLowerCase()}|${entry.size}`
  for (const entry of files)
    twins.set(twinKey(entry), (twins.get(twinKey(entry)) || 0) + 1)
  const claimed = new Set<string>()
  const missing: string[] = []
  let moved = 0
  progress?.('Refazendo as pastas do jogo extraído (sem extrair de novo)…')
  for (const entry of files) {
    const target = resolve(folder, ...entry.name.split('/'))
    if (!within(folder, target)) continue
    const loose = join(folder, basename(entry.name))
    const key = loose.toLowerCase()
    if (resolve(loose).toLowerCase() === target.toLowerCase()) {
      claimed.add(key)
      continue
    }
    const info =
      claimed.has(key) || (twins.get(twinKey(entry)) || 0) > 1
        ? undefined
        : await stat(loose).catch(() => undefined)
    if (info?.isFile() && info.size === entry.size) {
      await mkdir(dirname(target), { recursive: true })
      await rename(loose, target)
      claimed.add(key)
      moved++
    } else if (!existsSync(target)) missing.push(entry.name)
  }
  if (missing.length) {
    progress?.(
      `Extraindo de novo ${missing.length} arquivo(s) que tinham o mesmo nome de outros…`
    )
    if (tool.kind !== '7zip')
      throw new Error(
        'Instale o 7-Zip para o Ghost refazer as pastas do jogo extraído.'
      )
    for (let i = 0; i < missing.length; i += 100)
      await archiveCommand(tool, [
        'x',
        `-o${resolve(folder)}`,
        '-y',
        '-aoa',
        '-p-',
        '-spd',
        '--',
        resolve(archive),
        ...missing.slice(i, i + 100).map((name) => name.replace(/\//g, '\\'))
      ])
  }
  // Sobras soltas na raiz (cópias de nomes repetidos, que voltaram do pacote no lugar certo).
  const rootNames = new Set(
    files
      .filter((entry) => !entry.name.includes('/'))
      .map((entry) => entry.name.toLowerCase())
  )
  const packed = new Set(
    files.map((entry) => basename(entry.name).toLowerCase())
  )
  for (const item of await readdir(folder, { withFileTypes: true })) {
    const name = item.name.toLowerCase()
    if (item.isFile() && packed.has(name) && !rootNames.has(name))
      await rm(join(folder, item.name), { force: true })
  }
  return { moved, extracted: missing.length }
}
