import {
  isSourceUrl,
  sourceDomains,
  canonicalSourceUrl
} from './sourceSettings'
import type { PluginManifest } from 'common/types/plugins'
import { DIRECT_HOSTERS } from './directHosters'
import { TRUSTED_GAME_MIRROR_DOMAINS } from './networkGuard'

export const ROM_SOURCES = [
  { id: 'com.ghost.nxbrew-source', name: 'NXBrew', domain: 'nxbrew.net' },
  { id: 'com.ghost.nswgf-source', name: 'NSWGF', domain: 'nswgf.com' },
  { id: 'com.ghost.romslab-source', name: 'RomsLab', domain: 'romslab.com' }
] as const
export const ROM_DIRECT_ID = 'rom-browser-direct'
export function romSource(id: string) {
  return ROM_SOURCES.find((source) => source.id === id)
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
      ...TRUSTED_GAME_MIRROR_DOMAINS,
      ...Object.values(DIRECT_HOSTERS).flat(),
      ...(source.name === 'RomsLab' ? ['filekeeper.net'] : [])
    ]
  }
}
