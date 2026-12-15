/**
 * Recomps de Switch que pedem UMA pasta com os pacotes do jogo (o .nsp/.xci do jogo base, o .nsp da atualização, as
 * DLCs quando aceitas) e o prod.keys juntos (Age of Calamity, Cadence of Hyrule). A pasta de ROMs do usuário tem
 * outros jogos e não pode receber nada, então o Ghost monta essa pasta dentro da instalação do recomp
 * (recompdata/input): com hard links quando a instalação está no mesmo disco das ROMs (instantâneo, sem ocupar
 * espaço) e com cópias quando está em outro disco (as cópias ficam e só são refeitas se o arquivo mudar). Os
 * arquivos originais só são lidos.
 */
import { copyFile, link, mkdir, readdir, rm, stat } from 'fs/promises'
import { basename, join } from 'path'
import {
  baseTitleId,
  findDlcs,
  findUpdates,
  titleIdOf,
  versionsInLabel
} from './switchGame'

/** Rótulo do projeto pedindo a pasta com os pacotes (NSP/XCI) e não a pasta extraída (exefs/romfs). */
export function wantsPackageFolder(label?: string): boolean {
  const text = String(label || '')
  return (
    /\b(nsp|xci|nsz|xcz)s?\b/i.test(text) && !/\b(exefs|romfs)\b/i.test(text)
  )
}

/** O rótulo aceita DLCs ("any DLC NSPs"); sem citar DLC, elas ficam de fora (Cadence: "DLC is not supported"). */
export const acceptsDlcs = (label?: string) =>
  /\bdlcs?\b/i.test(String(label || '')) &&
  !/\bdlcs?\b[^.]*\bnot\b/i.test(String(label || ''))

export interface SwitchBundleResult {
  folder: string
  update?: string
  dlcs: string[]
  /** true: hard links (mesmo disco); false: cópias. */
  linked: boolean
}

export async function buildSwitchBundle(options: {
  rom: string
  romsDirectory: string
  keysFile: string
  target: string
  label?: string
  progress?: (message: string) => void
}): Promise<SwitchBundleResult> {
  const { rom, romsDirectory, keysFile, target, label } = options
  const id = titleIdOf(rom)
  if (!id)
    throw new Error(
      `Não deu para saber qual jogo é ${basename(rom)}: o nome do arquivo precisa do ID do jogo entre colchetes (ex.: [01002B00111A2000]).`
    )
  const baseId = baseTitleId(id)
  const updateId = (BigInt(`0x${baseId}`) | BigInt(0x800))
    .toString(16)
    .padStart(16, '0')
    .toUpperCase()
  const updates = await findUpdates(romsDirectory, baseId, true)
  // "the base game 1.0.0 …, the 1.5.0 update": a versão do jogo base não é atualização.
  const versions = versionsInLabel(label).filter(
    (version) => !/^1\.0\.0$/.test(version)
  )
  if (versions.length && !updates.length)
    throw new Error(
      `Este recomp pede a atualização ${versions.join(' ou ')} do jogo, e ela não está na pasta de ROMs. Coloque o .nsp da atualização (Title ID ${updateId}) em qualquer lugar dentro da pasta de ROMs (${romsDirectory}) e tente de novo.`
    )
  const update = updates[0]
  const dlcs = acceptsDlcs(label)
    ? (await findDlcs(romsDirectory, baseId, ['nsp', 'nsz'])).map(
        (dlc) => dlc.path
      )
    : []
  const wanted = [rom, ...(update ? [update] : []), ...dlcs]

  await mkdir(target, { recursive: true })
  const names = new Set([...wanted.map((file) => basename(file)), 'prod.keys'])
  // Sobra de uma montagem anterior (outra versão da atualização, DLC removida): sai.
  for (const name of await readdir(target).catch(() => [] as string[]))
    if (!names.has(name))
      await rm(join(target, name), { recursive: true, force: true })

  let linked = true
  for (const file of wanted) {
    const dest = join(target, basename(file))
    const source = await stat(file)
    const current = await stat(dest).catch(() => undefined)
    if (
      current &&
      current.size === source.size &&
      current.mtimeMs >= source.mtimeMs
    )
      continue
    await rm(dest, { force: true })
    try {
      await link(file, dest)
    } catch {
      // Outro disco (ou sistema sem hard link): copia.
      linked = false
      options.progress?.(
        `Copiando ${basename(file)} para a pasta do recomp (as ROMs estão em outro disco)…`
      )
      await copyFile(file, dest)
    }
  }
  await copyFile(keysFile, join(target, 'prod.keys'))
  return { folder: target, update, dlcs, linked }
}

/**
 * A atualização está como opcional no manifesto, mas o rótulo do JOGO pede essa versão ("Your Pokémon Scarlet or
 * Violet 4.0.0 copy") e a ROM é o jogo base (.nsp/.xci, versão 0): sem a atualização o recomp recusa o build.
 * Devolve o aviso em português (versão e Title ID da atualização) ou undefined quando dá para seguir.
 */
export function updateRequiredByLabel(
  gameLabel: string | undefined,
  versions: string[] | undefined,
  rom: string | undefined
): string | undefined {
  if (!rom || !versions?.length || !/\.(nsp|xci|nsz|xcz)$/i.test(rom))
    return undefined
  const cited = versionsInLabel(gameLabel)
  const wanted = versions.filter((version) => cited.includes(version))
  if (!wanted.length) return undefined
  const id = titleIdOf(rom)
  const updateId = id ? `${baseTitleId(id).slice(0, 13)}800`.toUpperCase() : ''
  return `Este recomp precisa da atualização ${wanted.join(' ou ')} de ${basename(
    rom
  )
    .replace(/\s*\[.*$/, '')
    .replace(
      /\.[^.]+$/,
      ''
    )}${updateId ? ` (Title ID ${updateId})` : ''}, e ela não está na pasta de ROMs. Coloque o .nsp dessa atualização em qualquer lugar dentro da pasta de ROMs (pode ser numa subpasta, como "switch updates e dlcs") e clique em "Tentar de novo".`
}
