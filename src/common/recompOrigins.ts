/**
 * Registro canônico de todas as plataformas/consoles oficiais do catálogo do RecompLauncher
 * (`https://recomplauncher.com/pc-catalog.json` → `origins`, 38 plataformas + fallback `sms`).
 * Mantém paridade entre catálogo, detecção de ROMs, tradução de rótulos, cores e ícones.
 */

export interface RecompOriginMeta {
  id: string
  name: string
  accent: string
  hue: number
  nonConsole?: boolean
}

export const RECOMP_ORIGINS_REGISTRY: readonly RecompOriginMeta[] = [
  { id: '3ds', name: 'Nintendo 3DS', accent: '#e60012', hue: 206 },
  { id: 'amiga', name: 'Amiga', accent: '#e5762b', hue: 202 },
  { id: 'arcade', name: 'Arcade', accent: '#f59e0b', hue: 214 },
  { id: 'atari2600', name: 'Atari 2600', accent: '#ef4444', hue: 212 },
  { id: 'cdi', name: 'CD-i', accent: '#2bb3a3', hue: 194 },
  { id: 'dc', name: 'Dreamcast', accent: '#ff6a00', hue: 196 },
  { id: 'ds', name: 'Nintendo DS', accent: '#38bdf8', hue: 198 },
  { id: 'gb', name: 'Game Boy', accent: '#818cf8', hue: 240 },
  { id: 'gba', name: 'Game Boy Advance', accent: '#818cf8', hue: 238 },
  { id: 'gbc', name: 'Game Boy Color', accent: '#f2c12e', hue: 236 },
  { id: 'gc', name: 'GameCube', accent: '#8b7bff', hue: 234 },
  { id: 'genesis', name: 'Genesis', accent: '#1f6fd1', hue: 220 },
  { id: 'gg', name: 'Game Gear', accent: '#3b82c4', hue: 218 },
  { id: 'mobile', name: 'Mobile', accent: '#a855f7', hue: 188, nonConsole: true },
  { id: 'n64', name: 'Nintendo 64', accent: '#00b85c', hue: 186 },
  { id: 'nes', name: 'NES', accent: '#e60012', hue: 218 },
  { id: 'other', name: 'Other', accent: '#94a3b8', hue: 215, nonConsole: true },
  { id: 'pc', name: 'PC', accent: '#38bdf8', hue: 202, nonConsole: true },
  { id: 'pce', name: 'TurboGrafx-16', accent: '#c25bd6', hue: 226 },
  { id: 'ps1', name: 'PlayStation', accent: '#3b82f6', hue: 224 },
  { id: 'ps2', name: 'PlayStation 2', accent: '#3b82f6', hue: 226 },
  { id: 'ps3', name: 'PlayStation 3', accent: '#3b82f6', hue: 204 },
  { id: 'ps4', name: 'PlayStation 4', accent: '#3b82f6', hue: 216 },
  { id: 'ps5', name: 'PlayStation 5', accent: '#60a5fa', hue: 214 },
  { id: 'psp', name: 'PSP', accent: '#3b82f6', hue: 208 },
  { id: 's32x', name: '32X', accent: '#d4a017', hue: 222 },
  { id: 'saturn', name: 'Saturn', accent: '#0ea5e9', hue: 230 },
  { id: 'sms', name: 'Master System', accent: '#ef4444', hue: 216 },
  { id: 'snes', name: 'Super Nintendo', accent: '#a78bfa', hue: 228 },
  { id: 'switch', name: 'Nintendo Switch', accent: '#e60012', hue: 213 },
  { id: 'switch2', name: 'Nintendo Switch 2', accent: '#e60012', hue: 222 },
  { id: 'vb', name: 'Virtual Boy', accent: '#e60012', hue: 210 },
  { id: 'vita', name: 'PS Vita', accent: '#3b82f6', hue: 210 },
  { id: 'wii', name: 'Wii', accent: '#38bdf8', hue: 200 },
  { id: 'wiiu', name: 'Wii U', accent: '#009ac7', hue: 192 },
  { id: 'x360', name: 'Xbox 360', accent: '#22c55e', hue: 194 },
  { id: 'xbox', name: 'Xbox', accent: '#22c55e', hue: 190 },
  { id: 'xone', name: 'Xbox One', accent: '#22c55e', hue: 192 },
  { id: 'xseries', name: 'Xbox Series X|S', accent: '#22c55e', hue: 196 }
]

export const RECOMP_ORIGIN_BY_ID: Record<string, RecompOriginMeta> =
  Object.fromEntries(RECOMP_ORIGINS_REGISTRY.map((item) => [item.id, item]))

export const RECOMP_NON_CONSOLE_ORIGINS = new Set(
  RECOMP_ORIGINS_REGISTRY.filter((item) => item.nonConsole).map(
    (item) => item.id
  )
)

/**
 * Ordena as plataformas de A a Z pelo nome de exibição (como `originsAZ()` no RecompLauncher,
 * trazendo `32X` logo no início), mantendo `Other` / `Outros` no final quando aplicável.
 */
export function sortRecompOrigins<T extends { id: string; name: string }>(
  origins: readonly T[]
): T[] {
  return [...origins].sort((a, b) => {
    const aOther = a.id === 'other'
    const bOther = b.id === 'other'
    if (aOther !== bOther) return aOther ? 1 : -1
    return a.name.localeCompare(b.name, 'pt-BR', {
      numeric: true,
      sensitivity: 'base'
    })
  })
}
