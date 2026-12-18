import {
  isSourceUrl,
  sourceDomains,
  canonicalSourceUrl
} from './sourceSettings'
import type { PluginManifest } from 'common/types/plugins'
import { DIRECT_HOSTERS } from './directHosters'
import { TRUSTED_GAME_MIRROR_DOMAINS } from './networkGuard'

export const ROM_SOURCES = [
  {
    id: 'com.ghost.nxbrew-source',
    name: 'NXBrew',
    domain: 'nxbrew.net',
    hosts: [] as readonly string[]
  },
  {
    id: 'com.ghost.nswgf-source',
    name: 'NSWGF',
    domain: 'nswgf.com',
    hosts: [] as readonly string[]
  },
  {
    id: 'com.ghost.romslab-source',
    name: 'RomsLab',
    domain: 'romslab.com',
    hosts: ['filekeeper.net'] as readonly string[]
  },
  {
    id: 'com.ghost.dlpsgame-source',
    name: 'DLPSGame',
    domain: 'dlpsgame.com',
    hosts: [
      'dlpsgame.org',
      'dlpsgame.net',
      'akirabox.com',
      'filecrypt.cc',
      'filecrypt.co',
      'urlbluemedia.shop'
    ] as readonly string[]
  },
  {
    id: 'com.ghost.ziperto-source',
    name: 'Ziperto',
    domain: 'ziperto.com',
    hosts: [
      'akirabox.com',
      'filecrypt.cc',
      'filecrypt.co',
      'megaup.net'
    ] as readonly string[]
  },
  {
    id: 'com.ghost.orbispatches-source',
    name: 'ORBISPatches',
    domain: 'orbispatches.com',
    hosts: [
      'cdn.orbispatches.com',
      'dl.playstation.net',
      'gs2.ww.prod.dl.playstation.net',
      'gst.prod.dl.playstation.net',
      'gs2.sony.net'
    ] as readonly string[]
  },
  {
    id: 'com.ghost.retrovault-source',
    name: 'RetroVault',
    domain: 'retrovault.ch',
    hosts: [
      'cdn.retrovault.ch',
      'dl.retrovault.ch',
      'akirabox.com',
      'filecrypt.cc',
      'filecrypt.co',
      'megaup.net'
    ] as readonly string[]
  },
  {
    id: 'com.ghost.vimm-source',
    name: "Vimm's Lair",
    domain: 'vimm.net',
    hosts: [
      'dl.vimm.net',
      'dl2.vimm.net',
      'dl3.vimm.net',
      'download2.vimm.net',
      'download3.vimm.net'
    ] as readonly string[]
  }
] as const
export const ROM_DIRECT_ID = 'rom-browser-direct'
export function romSource(id: string) {
  return ROM_SOURCES.find((source) => source.id === id)
}
export function romSourceByAlias(value: string) {
  const clean = (value || '').toLowerCase()
  if (!clean) return undefined
  return ROM_SOURCES.find(
    (source) =>
      source.id === clean ||
      clean === source.id.replace('com.ghost.', '').replace('-source', '') ||
      clean === source.name.toLowerCase() ||
      clean.includes(source.domain)
  )
}
export function romPageUrl(id: string, value: string): string {
  const source = romSource(id)
  const url = new URL(value)
  if (
    !source ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !isSourceUrl(id, value) ||
    url.pathname === '/'
  )
    throw new Error('Página da ROM inválida para esta fonte.')
  url.hash = ''
  return canonicalSourceUrl(id, url.href)
}
export function romManifest(id: string): PluginManifest {
  const source = romSource(id)
  if (!source) throw new Error('Fonte de ROM não reconhecida.')
  return {
    id,
    name: source.name,
    version: '1.0.0',
    description: 'Download de ROM',
    author: 'Ghost',
    type: 'game-source',
    permissions: ['network'],
    allowedDomains: [
      ...sourceDomains(id),
      'challenges.cloudflare.com',
      ...TRUSTED_GAME_MIRROR_DOMAINS,
      ...Object.values(DIRECT_HOSTERS).flat(),
      ...source.hosts
    ]
  }
}
