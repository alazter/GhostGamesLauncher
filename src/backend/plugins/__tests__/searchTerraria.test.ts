import { groupGamesByTitle } from 'common/externalGameGroups'
import { externalTitleKey } from 'common/externalTitle'
import type { GhostSearchResult } from 'common/types/plugins'

const r = (
  providerId: string,
  title: string,
  platform: 'windows' | 'switch',
  version?: string,
  sourceDate?: string
): GhostSearchResult => ({
  id: `https://${providerId}.example/${title}`,
  pageUrl: `https://${providerId}.example/${title}`,
  title,
  providerId,
  providerName: providerId,
  platform,
  version,
  sourceDate
})

it('busca "Terraria": as 8 lojas de PC num grupo, Switch separado, e o grupo do PC corresponde à busca', () => {
  const games = [
    r('nswgf', 'Terraria', 'switch'),
    r('nswgf', 'Terraria Switch NSP + Update', 'switch'),
    r('romslab', 'Terraria', 'switch', 'Update 1.600.16050'),
    r('gamebounty', 'Terraria', 'windows', 'Build 26902183', '2026-11-20'),
    r('kryo', 'Terraria', 'windows'),
    r(
      'steamrip',
      'Terraria Free Download (v1.4.5.8 + Co-op)',
      'windows',
      'v1.4.5.8'
    ),
    r('ankergames', 'Terraria', 'windows', 'v1.4.5.8'),
    r('online-fix', 'Terraria', 'windows'),
    r('zeigames', 'Terraria', 'windows', 'v1.4.5.6'),
    r('astralgames', 'Terraria', 'windows', 'Build 21000000'),
    r('steamunderground', 'Terraria', 'windows', 'Build 26902183')
  ]
  const groups = groupGamesByTitle(games)
  expect(groups.map((g) => g.platform)).toEqual(['windows', 'switch'])
  expect(groups[0].canonicalTitle).toBe('Terraria')
  expect(groups[0].allSources).toHaveLength(8)
  // Build mais nova primeiro (GameBounty e SteamUnderground empatam na build; GameBounty tem data).
  expect(groups[0].allSources[0].providerId).toBe('gamebounty')
  // Regra da tela: primeiro grupo cujo nome limpo é igual ao termo buscado → PC.
  const exact = groups.find(
    (g) => externalTitleKey(g.canonicalTitle) === externalTitleKey('Terraria')
  )
  expect(exact?.platform).toBe('windows')
})
