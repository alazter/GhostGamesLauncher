/**
 * "Extras e mods" dos recomps: o que o próprio recomp declara (DLSS da NVIDIA, pasta de mods, opções de preparação
 * que baixam arquivos da NVIDIA) e os mods da comunidade que o README dele cita. Funções puras: o manager lê os
 * arquivos e decide. Regra: conteúdo oficial (do recomp ou do GitHub da NVIDIA) o Ghost instala sozinho; o da
 * comunidade só aparece, com a origem, e entra quando o usuário escolhe o arquivo que ele mesmo baixou.
 */
import type { RecompCommunityMod } from 'common/types/recomp'

type Json = Record<string, any>

/** Entrada do manifesto que é o NVIDIA DLSS (runtime compartilhado do RecompLauncher ou o nvngx_dlss.dll). */
export function isDlssInput(input: Json): boolean {
  if (!input || typeof input !== 'object') return false
  if (input.shared === 'nvidia.dlss') return true
  const label = `${input.label || ''} ${input.id || ''}`
  const formats: Json[] = Array.isArray(input.formats) ? input.formats : []
  const onlyFolders =
    formats.length > 0 && formats.every((format) => format.type === 'folder')
  return (
    !onlyFolders &&
    (/nvngx_dlss/i.test(label) ||
      (/\bdlss\b/i.test(label) &&
        (input.role === 'runtime' ||
          formats.some((format) =>
            (format.extensions || []).some((ext: string) => /^dll$/i.test(ext))
          ))))
  )
}

/**
 * Opções de preparação que baixam os arquivos da NVIDIA (DLSS, geração de quadros) do GitHub da própria NVIDIA
 * (Hotel Luigi, Age of Decomp). Só as do Windows, para placa NVIDIA e com a licença no GitHub da NVIDIA.
 */
export function nvidiaPrepareOptions(
  prepare: Json | undefined
): Array<{ id: string; label: string; args: string[]; license?: string }> {
  const options: Json[] = Array.isArray(prepare?.options) ? prepare.options : []
  return options
    .filter(
      (option) =>
        option &&
        option.gpu === 'nvidia' &&
        (!Array.isArray(option.os) || option.os.includes('windows')) &&
        Array.isArray(option.args) &&
        option.args.every((arg: unknown) => typeof arg === 'string') &&
        /^https:\/\/github\.com\/NVIDIA\//i.test(String(option.license?.url))
    )
    .map((option) => ({
      id: String(option.id || ''),
      label: String(option.label || option.id || ''),
      args: option.args as string[],
      license: option.license?.url as string | undefined
    }))
}

/** Placa NVIDIA RTX (ou Quadro RTX/RTX A-series) pelo nome ou pelo fabricante 10de. */
export function isNvidiaRtx(
  gpus: Array<{
    vendorId?: string
    deviceString?: string
    vendorString?: string
    name?: string
  }>
): boolean {
  return gpus.some((gpu) => {
    const name = `${gpu.deviceString || ''} ${gpu.name || ''}`
    const nvidia =
      /^10de$/i.test(gpu.vendorId || '') ||
      /nvidia/i.test(`${gpu.vendorString || ''} ${name}`)
    return nvidia && /\bRTX\b/i.test(name)
  })
}

const MOD_SITES: Array<[RegExp, string]> = [
  [/thunderstore\.io/i, 'Thunderstore'],
  [/gamebanana\.com/i, 'GameBanana'],
  [/nexusmods\.com/i, 'NexusMods'],
  [/moddb\.com/i, 'ModDB'],
  [/henrikomagnifico\.com/i, 'Henriko Magnifico'],
  [/gamejolt\.com/i, 'Game Jolt'],
  [/itch\.io/i, 'itch.io'],
  [/mega\.nz/i, 'MEGA'],
  [/drive\.google\.com/i, 'Google Drive'],
  [/mediafire\.com/i, 'MediaFire']
]

const siteOf = (url: string) => {
  for (const [pattern, site] of MOD_SITES) if (pattern.test(url)) return site
  if (/github\.com/i.test(url)) return 'GitHub'
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Trecho que só dá crédito (o recomp refez a ideia por dentro): não há o que instalar. */
const CREDIT_ONLY =
  /none of their files are used|re-?implemented|reimplements?|inspired by|thanks? to|credits?\b|special thanks/i
const MOD_WORDS =
  /\b(mods?|texture|textures|hd pack|pack|patch|reshade|skin|model|add-?on)\b/i
/** Bibliotecas e ferramentas de desenvolvimento citadas no README: não são mods. */
const NOT_A_MOD =
  /libsdl|keystone-engine|\/llvm|ninja-build|microsoft\/|nvidia\/dlss|7-zip\.org|python\.org|vulkan|imgui|github\.com\/[^/]+\/[^/]+\/(issues|pulls|releases\/tag\/release-)/i

const clean = (text: string) =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Mods e pacotes da comunidade que o README cita com link (GameBanana, NexusMods, ModDB, site do autor, GitHub de
 * um mod). Ignora os trechos de crédito ("re-implemented in the recomp; none of their files are used") e links de
 * bibliotecas. Nome: o texto do link em Markdown, o negrito da linha ou o começo da linha; autor: "by X".
 */
export function communityModsFromReadme(text: string): RecompCommunityMod[] {
  const lines = String(text || '').split(/\r?\n/)
  const found = new Map<string, RecompCommunityMod>()
  // Contexto do bloco: o cabeçalho e o parágrafo que abre a lista valem para os itens dela.
  let blockIntro = ''
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (/^\s*#/.test(line)) blockIntro = line
    else if (/^\s*$/.test(line)) {
      // Linha em branco depois do parágrafo de abertura: o próximo bloco começa do zero, exceto em listas.
      const next = lines[index + 1] || ''
      if (!/^\s*[-*+]\s/.test(next)) blockIntro = ''
    } else if (!/^\s*[-*+]\s/.test(line) && !/^\s{2,}\S/.test(line))
      blockIntro = `${blockIntro} ${line}`
    // Item de lista quebrado em duas linhas: o link pode estar na de baixo.
    const item =
      /^\s{2,}\S/.test(line) && index > 0 ? `${lines[index - 1]} ${line}` : line
    const urls = [...line.matchAll(/https?:\/\/[^\s)"'\]<>]+/g)].map((match) =>
      match[0].replace(/[.,;:]+$/, '')
    )
    // Tabelas de licenças/créditos de bibliotecas ("| SDL 3 | 3.4.18 | zlib | https://…") não são mods.
    if (
      /^\s*\|/.test(line) ||
      /\b(MIT|zlib|BSD|GPL|Apache)\b/.test(line) ||
      /\b(licen[cs]e|drivers?)\b/i.test(line)
    )
      continue
    for (const url of urls) {
      if (NOT_A_MOD.test(url)) continue
      const site = siteOf(url)
      const known = MOD_SITES.some(([pattern]) => pattern.test(url))
      if (!known && !(site === 'GitHub' && MOD_WORDS.test(item))) continue
      if (!MOD_WORDS.test(`${item} ${blockIntro}`) && !known) continue
      if (CREDIT_ONLY.test(blockIntro) || CREDIT_ONLY.test(item)) continue
      const key = url.toLowerCase().replace(/\/+$/, '')
      if (found.has(key)) continue
      const linkText = item.match(
        new RegExp(
          `\\[([^\\]]+)\\]\\(${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`
        )
      )?.[1]
      const bold = item.match(/\*\*([^*]+)\*\*/)?.[1]
      const name = clean(
        bold && !/^\[/.test(bold) ? bold : linkText || bold || ''
      ).replace(/:$/, '')
      const author = clean(
        item.match(/\bby\s+([^:([\n-]+?)(?:\s*[:(\-–]|$)/)?.[1] || ''
      )
      const community = url.match(/thunderstore\.io\/c\/([^/?#]+)\/?$/i)?.[1]
      found.set(key, {
        name: community
          ? `Mods da comunidade ${community} no Thunderstore`
          : name || site,
        compatible: compatibleVersion(item),
        author: author || undefined,
        url,
        site,
        note: clean(item).slice(0, 220)
      })
    }
  }
  return [...found.values()]
}

/** Versão com que o mod funciona, quando a linha diz ("for v1.2.0", "requires 1.4.1", "(v2.0+)"). */
export function compatibleVersion(text: string): string | undefined {
  const match =
    String(text || '').match(
      /\b(?:for|requires?|needs?|compatible with|works (?:with|on)|built for|tested on)\s+(?:the\s+)?(?:[a-z ]{0,20}?\s)?v?(\d+\.\d+(?:\.\d+)?\+?)/i
    ) || String(text || '').match(/\(v(\d+\.\d+(?:\.\d+)?\+?)\)/i)
  return match?.[1]
}

/** Arquivos de mod que vão soltos na pasta de mods (mods do N64Recomp, .nrm), sem pasta própria. */
export const looseModFile = (name: string) => /\.nrm$/i.test(name)

/** O README diz que o recomp tem gerenciador de mods próprio (página de Mods, loader com ordem de carga...). */
export function ownModManagerHint(text: string): string | undefined {
  const line = String(text || '')
    .split(/\r?\n/)
    .find((item) =>
      /(mods? page|mods? tab|mod loader|mod manager|load order|installs? it in one click)/i.test(
        item
      )
    )
  return line ? clean(line).slice(0, 220) : undefined
}

/** Pastas de mods declaradas no manifesto (`folders.mods`) com os curingas já trocados por `fill`. */
export function modsFoldersOf(
  launcher: Json | undefined,
  fill: (value: string) => string
): string[] {
  const folders = launcher?.folders?.mods
  return (Array.isArray(folders) ? folders : [])
    .map((item: Json) =>
      typeof item?.path === 'string' ? fill(item.path) : ''
    )
    .filter(Boolean)
}

/** Programas e scripts dentro de um pacote de mod: o Ghost nunca executa, só avisa. */
export const programsIn = (names: string[]) =>
  names.filter((name) =>
    /\.(exe|bat|cmd|ps1|vbs|js|msi|scr|com|sh|py|jar|dll)$/i.test(name)
  )

/** Pasta do mod dentro da pasta de mods: o nome do arquivo baixado, sem extensão nem caracteres proibidos. */
export function modFolderName(file: string): string {
  const base = String(file || '')
    .split(/[\\/]/)
    .pop()!
    .replace(/\.(zip|7z|rar)$/i, '')
  return (
    base
      // eslint-disable-next-line no-control-regex
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\.+$/, '') || 'mod'
  )
}
