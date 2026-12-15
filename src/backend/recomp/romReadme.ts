import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'fs'
import { join } from 'path'
import type { RecompEntry, RecompReadmeMatch } from 'common/types/recomp'
import {
  contentFactsFromText,
  hasContentFacts,
  type ContentFacts
} from 'common/recompContentFacts'
import {
  readmeRomSentences,
  romFactLines,
  romFactsFromText,
  romMatchData
} from 'common/recompRomFacts'
import { logInfo, LogPrefix } from 'backend/logger'
import { experimentalPage } from 'backend/plugins/adaptiveSource'
import type { PluginManifest } from 'common/types/plugins'

/**
 * Quando o catálogo do RecompLauncher só diz "Your own copy of X", o Ghost lê o README do projeto e tira de lá
 * o que identifica a ROM certa (região, versão do jogo, serial, Title/Build ID, hash e formato). Os fatos ficam
 * num cache em disco (`readme-facts.json`) e entram no catálogo como `romFacts`, para os cards, os detalhes,
 * a fila manual e a janela de mensagens mostrarem a ROM compatível com precisão.
 */
interface ReadmeFact {
  tag: string
  checkedAt: string
  facts: string[]
  /** Para o detector: IDs, região e hash da ROM certa. Sem este campo (cache antigo), o README é lido de novo. */
  match?: RecompReadmeMatch
  /** Atualização, DLCs e addons citados no README (recompContentFacts). */
  content?: ContentFacts
}

// README relido a cada 2 dias (ou na hora, quando sai release nova do recomp).
const TTL_MS = 2 * 24 * 60 * 60 * 1000
const CONCURRENCY = 3
const USER_AGENT = 'GhostGamesLauncher-Recomp/1.0'

/** URLs do README no repositório (GitHub, GitLab ou Forgejo). */
export function readmeUrls(
  entry: Pick<RecompEntry, 'repo' | 'host'>
): string[] {
  const repo = (entry.repo || '').replace(/^\/+|\/+$/g, '')
  if (!repo) return []
  const names = ['README.md', 'readme.md', 'README.MD', 'Readme.md']
  if (entry.host === 'gitlab')
    return names.map((name) => `https://gitlab.com/${repo}/-/raw/HEAD/${name}`)
  if (entry.host === 'forgejo')
    return ['main', 'master'].flatMap((branch) =>
      names
        .slice(0, 2)
        .map((name) => `https://${repo}/raw/branch/${branch}/${name}`)
    )
  return names.map(
    (name) => `https://raw.githubusercontent.com/${repo}/HEAD/${name}`
  )
}

/** Fatos sobre a ROM num README (em português), sem confundir com a versão do próprio recomp. */
export function factsFromReadme(
  markdown: string,
  entry: Pick<RecompEntry, 'version' | 'tag'>
): string[] {
  return readReadme(markdown, entry).lines
}

/** Linhas para mostrar e dados para o detector, lidos do README. */
export function readReadme(
  markdown: string,
  entry: Pick<RecompEntry, 'version' | 'tag'>
): { lines: string[]; match: RecompReadmeMatch } {
  const text = readmeRomSentences(markdown)
  if (!text) return { lines: [], match: { ids: [], regions: [], hashes: [] } }
  const facts = romFactsFromText(
    text,
    [entry.version, entry.tag].filter(Boolean)
  )
  // No README, "0.x" quase sempre é a versão do próprio recomp, não a do jogo.
  facts.versions = facts.versions.filter((version) => !/^0\.\d/.test(version))
  return { lines: romFactLines(facts), match: romMatchData(facts) }
}

const hasMatch = (match?: RecompReadmeMatch) =>
  Boolean(
    match && (match.ids.length || match.regions.length || match.hashes.length)
  )

/** O catálogo já diz algo preciso sobre a ROM? Então o README não é preciso. */
export function catalogIsSpecific(entry: RecompEntry): boolean {
  if (entry.romIds?.length || entry.romNupBuildIds?.length) return true
  if (entry.romDumps?.some((dump) => dump.name || dump.crc32)) return true
  const facts = romFactsFromText(
    [entry.romLabel, entry.needs].filter(Boolean).join(' ')
  )
  return Boolean(
    facts.serials.length ||
    facts.versions.length ||
    facts.buildIds.length ||
    facts.titleIds.length ||
    facts.regions.length ||
    facts.hashes.length
  )
}

/** Sites que o motor pode abrir para ler o README (o proxy do motor bloqueia qualquer outro). */
function engineManifest(
  entry: Pick<RecompEntry, 'repo' | 'host'>
): PluginManifest {
  const forgejo =
    entry.host === 'forgejo' ? [(entry.repo || '').split('/')[0]] : []
  return {
    id: 'com.ghost.recomp-readme',
    name: 'Recomp: README dos projetos',
    version: '1.0.0',
    author: 'Ghost',
    description: 'Lê o README do projeto para saber qual ROM o recomp aceita',
    type: 'metadata',
    permissions: ['network'],
    allowedDomains: [
      'raw.githubusercontent.com',
      'github.com',
      'gitlab.com',
      ...forgejo
    ].filter(Boolean)
  }
}

/**
 * Plano B quando a leitura direta é bloqueada (limite de consultas, 403 ou erro de rede): o motor Obscura
 * abre o README (ou a página do repositório, que mostra o README) como um navegador. Sem motor instalado e
 * ligado, não faz nada.
 */
export async function readmeByEngine(
  entry: Pick<RecompEntry, 'repo' | 'host'>
): Promise<string | undefined> {
  const manifest = engineManifest(entry)
  const pages = [
    readmeUrls(entry)[0],
    entry.host === 'gitlab'
      ? `https://gitlab.com/${entry.repo}`
      : entry.host === 'forgejo'
        ? `https://${entry.repo}`
        : `https://github.com/${entry.repo}`
  ].filter(Boolean)
  for (const url of pages) {
    try {
      const html = await experimentalPage(url, manifest)
      if (html && html.length > 200) return html
    } catch {
      // próxima página
    }
  }
  return undefined
}

export class RecompReadmeFacts {
  private data?: Record<string, ReadmeFact>
  private running?: Promise<number>

  constructor(private readonly directory: string) {}

  private get file() {
    return join(this.directory, 'readme-facts.json')
  }

  private load(): Record<string, ReadmeFact> {
    if (this.data) return this.data
    try {
      this.data = existsSync(this.file)
        ? (JSON.parse(readFileSync(this.file, 'utf8')) as Record<
            string,
            ReadmeFact
          >)
        : {}
    } catch {
      this.data = {}
    }
    return this.data
  }

  private save() {
    mkdirSync(this.directory, { recursive: true })
    const temp = `${this.file}.tmp`
    writeFileSync(temp, JSON.stringify(this.load()))
    renameSync(temp, this.file)
  }

  /** Coloca os fatos já conhecidos nas entradas do catálogo (no próprio objeto). */
  apply(entries: RecompEntry[]): void {
    const data = this.load()
    for (const entry of entries) {
      const known = data[entry.id]
      if (known?.facts?.length) entry.romFacts = known.facts
      else delete entry.romFacts
      if (hasMatch(known?.match)) entry.romReadme = known.match
      else delete entry.romReadme
      if (hasContentFacts(known?.content))
        entry.readmeContentFacts = known.content
      else delete entry.readmeContentFacts
    }
  }

  private due(entry: RecompEntry): boolean {
    if (catalogIsSpecific(entry)) return false
    const known = this.load()[entry.id]
    return (
      !known ||
      !known.match ||
      known.tag !== (entry.tag || '') ||
      Date.now() - Date.parse(known.checkedAt) > TTL_MS
    )
  }

  private async fetchReadme(entry: RecompEntry): Promise<string | undefined> {
    let blocked = false
    for (const url of readmeUrls(entry)) {
      try {
        const response = await fetch(url, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(15000)
        })
        if (response.ok) return await response.text()
        // 404 = esse nome/ramo não existe; o resto (403, 429, 5xx) é bloqueio ou limite do site.
        if (response.status !== 404) blocked = true
      } catch {
        blocked = true
      }
    }
    // Bloqueado ou com limite de consultas: tenta pelo motor Obscura (navegador), sozinho, sem pedir nada.
    return blocked ? readmeByEngine(entry) : undefined
  }

  /**
   * Lê os READMEs que faltam (catálogo vago, novos ou com release nova) em segundo plano. Devolve quantos
   * recomps ganharam fatos novos; `onChange` avisa a cada lote para a tela atualizar.
   */
  enrich(entries: RecompEntry[], onChange?: () => void): Promise<number> {
    if (this.running) return this.running
    this.running = (async () => {
      const queue = entries.filter((entry) => this.due(entry))
      if (!queue.length) return 0
      const total = queue.length
      const data = this.load()
      let found = 0
      let sinceSave = 0
      const worker = async () => {
        for (;;) {
          const entry = queue.shift()
          if (!entry) return
          const markdown = await this.fetchReadme(entry)
          const read = markdown
            ? readReadme(markdown, entry)
            : { lines: [], match: { ids: [], regions: [], hashes: [] } }
          const content = markdown
            ? contentFactsFromText(
                markdown,
                entry.romIds?.find((id) => /^0[14]00/i.test(id)),
                [entry.version, entry.tag].filter(Boolean)
              )
            : undefined
          data[entry.id] = {
            tag: entry.tag || '',
            checkedAt: new Date().toISOString(),
            facts: read.lines,
            match: read.match,
            ...(hasContentFacts(content) ? { content } : {})
          }
          if (hasContentFacts(content)) entry.readmeContentFacts = content
          if (read.lines.length) {
            entry.romFacts = read.lines
            found++
          }
          if (hasMatch(read.match)) entry.romReadme = read.match
          // Só atualiza a tela no meio do caminho; o arquivo é gravado uma vez, no fim (poupa o SSD/HD).
          if (++sinceSave >= 40) {
            sinceSave = 0
            onChange?.()
          }
        }
      }
      await Promise.all(Array.from({ length: CONCURRENCY }, worker))
      this.save()
      logInfo(
        `README dos recomps: ${found} de ${total} lidos ganharam detalhes da ROM compatível.`,
        LogPrefix.Backend
      )
      onChange?.()
      return found
    })()
    return this.running.finally(() => {
      this.running = undefined
    })
  }
}
