import type { ExternalGamePlatform } from './types/plugins'

export function isConsolePlatform(platform?: string): boolean {
  return Boolean(platform && platform !== 'windows')
}

export function platformLabel(platform?: ExternalGamePlatform): string {
  switch (platform) {
    case 'switch':
      return 'Switch'
    case 'switch2':
      return 'Switch 2'
    case 'wiiu':
      return 'Wii U'
    case 'wii':
      return 'Wii'
    case '3ds':
      return '3DS'
    case 'nds':
      return 'NDS'
    case 'gc':
      return 'GameCube'
    case 'n64':
      return 'N64'
    case 'snes':
      return 'SNES'
    case 'nes':
      return 'NES'
    case 'gba':
      return 'GBA'
    case 'gb':
      return 'Game Boy'
    case 'ps5':
      return 'PS5'
    case 'ps4':
      return 'PS4'
    case 'ps3':
      return 'PS3'
    case 'ps2':
      return 'PS2'
    case 'ps1':
      return 'PS1'
    case 'psp':
      return 'PSP'
    case 'psvita':
      return 'PS Vita'
    case 'dc':
      return 'Dreamcast'
    case 'saturn':
      return 'Saturn'
    case 'genesis':
      return 'Mega Drive'
    case 'xbox':
      return 'Xbox'
    case 'x360':
      return 'Xbox 360'
    case 'retro':
      return 'Console'
    default:
      return 'PC'
  }
}

export function platformFullName(platform?: ExternalGamePlatform): string {
  switch (platform) {
    case 'switch':
      return 'Nintendo Switch'
    case 'switch2':
      return 'Nintendo Switch 2'
    case 'wiiu':
      return 'Nintendo Wii U'
    case 'wii':
      return 'Nintendo Wii'
    case '3ds':
      return 'Nintendo 3DS'
    case 'nds':
      return 'Nintendo DS'
    case 'gc':
      return 'Nintendo GameCube'
    case 'n64':
      return 'Nintendo 64'
    case 'snes':
      return 'Super Nintendo'
    case 'nes':
      return 'Nintendo (NES)'
    case 'gba':
      return 'Game Boy Advance'
    case 'gb':
      return 'Game Boy'
    case 'ps5':
      return 'PlayStation 5'
    case 'ps4':
      return 'PlayStation 4'
    case 'ps3':
      return 'PlayStation 3'
    case 'ps2':
      return 'PlayStation 2'
    case 'ps1':
      return 'PlayStation 1'
    case 'psp':
      return 'PlayStation Portable'
    case 'psvita':
      return 'PlayStation Vita'
    case 'dc':
      return 'Sega Dreamcast'
    case 'saturn':
      return 'Sega Saturn'
    case 'genesis':
      return 'Sega Genesis / Mega Drive'
    case 'xbox':
      return 'Xbox'
    case 'x360':
      return 'Xbox 360'
    case 'retro':
      return 'Console'
    default:
      return 'PC Windows'
  }
}

/**
 * Infere a plataforma de um título multi-plataforma (DLPSGame, Ziperto, etc.)
 * a partir do título e/ou URL do jogo.
 */
export function detectPlatformFromTitleOrUrl(
  title: string,
  url: string,
  fallback: ExternalGamePlatform = 'switch'
): ExternalGamePlatform {
  const hay = `${title} ${url}`
  if (/\bps5\b|\/ps5(?:-|\/)/i.test(hay)) return 'ps5'
  if (/\bps4\b|\bfpkg\b|\bcusa\d{5}\b|\/ps4(?:-|\/)/i.test(hay)) return 'ps4'
  if (/\bps3\b|\/ps3(?:-|\/)/i.test(hay)) return 'ps3'
  if (/\bps2\b|\/ps2(?:-|\/)/i.test(hay)) return 'ps2'
  if (/\bps[\s-]*vita\b|\bvita\b|\bvpk\b|\bnonpdrm\b|\/ps-vita/i.test(hay))
    return 'psvita'
  if (/\bpsp\b|\/psp(?:-|\/)/i.test(hay)) return 'psp'
  if (/\bps1\b|\bpsx\b|\/ps1(?:-|\/)|\/psx(?:-|\/)/i.test(hay)) return 'ps1'
  if (/\bswitch[\s-]*2\b|\bnup\b|\/switch-2/i.test(hay)) return 'switch2'
  if (
    /\bswitch\b|\bnsp\b|\bxci\b|\bnsz\b|\bxcz\b|\/nintendo-switch/i.test(hay)
  )
    return 'switch'
  if (/\bwii[\s-]*u\b|\bwiiu\b|\bloadiine\b|\bwua\b|\bwux\b|\bwud\b/i.test(hay))
    return 'wiiu'
  if (/\b3ds\b|\bcia\b|\bcci\b|\bcitra\b/i.test(hay)) return '3ds'
  if (/\bnds\b|\bnintendo[\s-]*ds\b|\bdsi\b/i.test(hay)) return 'nds'
  if (/\bgamecube\b|\bgcn\b|\bngc\b/i.test(hay)) return 'gc'
  if (/\bn64\b|\bnintendo[\s-]*64\b/i.test(hay)) return 'n64'
  if (/\bsnes\b|\bsuper[\s-]*nintendo\b|\bsuper[\s-]*famicom\b/i.test(hay))
    return 'snes'
  if (/\bgba\b|\bgame[\s-]*boy[\s-]*advance\b/i.test(hay)) return 'gba'
  if (/\bgbc\b|\bgame[\s-]*boy\b/i.test(hay)) return 'gb'
  if (/\bnes\b|\bfamicom\b/i.test(hay)) return 'nes'
  if (/\bdreamcast\b/i.test(hay)) return 'dc'
  if (/\bsaturn\b/i.test(hay)) return 'saturn'
  if (/\bgenesis\b|\bmega[\s-]*drive\b/i.test(hay)) return 'genesis'
  if (/\bwii\b|\bwbfs\b|\brvz\b/i.test(hay)) return 'wii'
  if (/\bxbox[\s-]*360\b|\bx360\b|\bxbla\b/i.test(hay)) return 'x360'
  if (/\bxbox\b/i.test(hay)) return 'xbox'
  if (/\bpc[\s-]*(?:game|iso|repack)\b|\/pc-games?\//i.test(hay))
    return 'windows'
  return fallback
}
