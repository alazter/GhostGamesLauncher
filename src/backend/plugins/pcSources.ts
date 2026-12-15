import {
  isSourceUrl,
  sourceDomains,
  canonicalSourceUrl
} from './sourceSettings'
import type { PluginManifest } from 'common/types/plugins'
import { DIRECT_HOSTERS } from './directHosters'
import { TRUSTED_GAME_MIRROR_DOMAINS } from './networkGuard'

/**
 * Fontes Windows genéricas com download automático pelo navegador isolado.
 * Seguem o mesmo fluxo do SteamRIP (janela com sessão própria, automação de
 * hospedagens, captura do pacote, extração e registro na biblioteca), sem
 * precisar de um transporte próprio por site.
 *
 * `hosts` lista domínios intermediários/espelhos observados em cada site e
 * fica restrito à sessão daquela fonte.
 */
export const PC_SOURCES = [
  {
    id: 'com.ghost.gamebounty-source',
    name: 'GameBounty',
    domain: 'gamebounty.st',
    // /api/dl/<slug>/<base64> redireciona para FilesYard, VikingFile,
    // FileDitch (.me), FileQ e Gofile (observados em 30/11/2026).
    hosts: ['filesyard.com', 'fileditchfiles.me', 'fileq.net']
  },
  {
    id: 'com.ghost.zeigames-source',
    name: 'ZeiGames',
    domain: 'zeigames.com',
    // Área de download usa o agregador ZeiLink (zeilink.net/c/<id>) com espelhos
    // FilesYard, VikingFile, Mocha e FileQ.
    hosts: ['zeilink.net', 'mocha.my', 'fileq.net']
  },
  {
    id: 'com.ghost.kryo-source',
    name: 'Kryoto',
    domain: 'kryo.to',
    // Botões de download observados: VikingFile, Mocha e Filez.
    hosts: ['mocha.my', 'filez.stream']
  },
  {
    id: 'com.ghost.astralgames-source',
    name: 'AstralGames',
    domain: 'astralgames.net',
    // "Direct Download" usa /api/direct-download/<id> → stor<N>.zeppla.online
    // (hospedado por mocha.my; legado bonker.dev); espelho alternativo usa pearcrypt.lol.
    hosts: ['bonker.dev', 'zeppla.online', 'mocha.my', 'pearcrypt.lol']
  },
  {
    id: 'com.ghost.steamunderground-source',
    name: 'SteamUnderground',
    domain: 'steamunderground.net',
    hosts: []
  }
] as const

type PcSource = (typeof PC_SOURCES)[number]
export const PC_DIRECT_ID = 'pc-browser-direct'
/** Download pelo TorBox (Web Download/debrid) a partir dos espelhos da página. */
export const PC_TORBOX_ID = 'pc-torbox-web'

export function pcSource(id: string): PcSource | undefined {
  return PC_SOURCES.find((source) => source.id === id)
}

/** Aceita também apelidos curtos (ex.: "gamebounty") enviados pela interface. */
export function pcSourceByAlias(value: string): PcSource | undefined {
  const clean = (value || '').toLowerCase()
  if (!clean) return undefined
  return PC_SOURCES.find(
    (source) =>
      source.id === clean ||
      clean === source.id.replace('com.ghost.', '').replace('-source', '') ||
      clean === source.name.toLowerCase() ||
      clean.includes(source.domain)
  )
}

export function pcGameUrl(id: string, value: string): string {
  const source = pcSource(id)
  const url = new URL(value)
  if (
    !source ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !isSourceUrl(id, value) ||
    url.pathname === '/'
  )
    throw new Error(
      `Página de jogo ${source?.name || ''} inválida.`.replace('  ', ' ')
    )
  url.hash = ''
  // Nenhuma dessas fontes usa query string na página do jogo; no ZeiGames ela
  // identifica um comentário (?do=findComment) e duplicava o mesmo jogo.
  url.search = ''
  if (source.domain === 'zeigames.com') {
    const topic = /^\/topic\/(\d+-[^/]+)/.exec(url.pathname)?.[1]
    if (!topic) throw new Error('Página de jogo ZeiGames inválida.')
    url.pathname = `/topic/${topic}/`
  }
  return canonicalSourceUrl(id, url.href)
}

export function pcManifest(id: string): PluginManifest {
  const source = pcSource(id)
  if (!source) throw new Error('Fonte de jogos não reconhecida.')
  return {
    id,
    name: source.name,
    version: '1.0.0',
    description: 'Download direto de jogo Windows',
    author: 'Ghost',
    type: 'game-source',
    permissions: ['network', 'game-sources'],
    allowedDomains: [
      ...sourceDomains(id),
      'challenges.cloudflare.com',
      ...TRUSTED_GAME_MIRROR_DOMAINS,
      ...Object.values(DIRECT_HOSTERS).flat(),
      ...source.hosts
    ]
  }
}
