export type InlineBundledStoreAsset =
  | 'steamrip'
  | 'anker'
  | 'onlinefix'
  | 'kryoto'
  | 'astralgames'
  | 'zeigames'
  | 'steamunderground'

export type InlineExternalStoreBrand =
  | {
      kind: 'asset'
      asset: InlineBundledStoreAsset
      alt: string
      wide?: boolean
      rounded?: boolean
    }
  | { kind: 'recomp' }
  | { kind: 'gamebounty' }
  | {
      kind: 'glyph'
      glyph: 'gamepad' | 'shield' | 'download'
      color: string
    }
  | { kind: 'remote'; src: string }
  | { kind: 'fallback' }

export function resolveInlineExternalStoreBrand(
  providerId?: string,
  providerName?: string,
  iconUrl?: string
): InlineExternalStoreBrand {
  const haystack =
    `${providerId || ''} ${providerName || ''} ${iconUrl || ''}`.toLowerCase()

  if (haystack.includes('steamrip')) {
    return {
      kind: 'asset',
      asset: 'steamrip',
      alt: 'SteamRIP',
      rounded: true
    }
  }
  if (haystack.includes('anker')) {
    return { kind: 'asset', asset: 'anker', alt: 'AnkerGames' }
  }
  if (
    haystack.includes('onlinefix') ||
    haystack.includes('online-fix') ||
    (haystack.includes('online') && haystack.includes('fix'))
  ) {
    return { kind: 'asset', asset: 'onlinefix', alt: 'Online-Fix' }
  }
  if (haystack.includes('kryo')) {
    return { kind: 'asset', asset: 'kryoto', alt: 'Kryoto' }
  }
  if (haystack.includes('astralgames')) {
    return { kind: 'asset', asset: 'astralgames', alt: 'AstralGames' }
  }
  if (haystack.includes('zeigames')) {
    return { kind: 'asset', asset: 'zeigames', alt: 'ZeiGames' }
  }
  if (haystack.includes('steamunderground')) {
    return {
      kind: 'asset',
      asset: 'steamunderground',
      alt: 'SteamUnderground',
      wide: true
    }
  }
  if (haystack.includes('recomp')) {
    return { kind: 'recomp' }
  }
  if (haystack.includes('nxbrew') || haystack.includes('nswgf')) {
    return { kind: 'glyph', glyph: 'gamepad', color: '#e52521' }
  }
  if (haystack.includes('romslab')) {
    return { kind: 'glyph', glyph: 'gamepad', color: '#ffb300' }
  }
  if (haystack.includes('dlpsgame')) {
    return { kind: 'glyph', glyph: 'gamepad', color: '#0070d1' }
  }
  if (haystack.includes('ziperto')) {
    return { kind: 'glyph', glyph: 'gamepad', color: '#a855f7' }
  }
  if (haystack.includes('orbispatches')) {
    return { kind: 'glyph', glyph: 'shield', color: '#38bdf8' }
  }
  if (haystack.includes('wiiudownloader')) {
    return { kind: 'glyph', glyph: 'download', color: '#009ac7' }
  }
  if (haystack.includes('retrovault')) {
    return { kind: 'glyph', glyph: 'gamepad', color: '#818cf8' }
  }
  if (haystack.includes('vimm')) {
    return { kind: 'glyph', glyph: 'gamepad', color: '#22c55e' }
  }
  if (haystack.includes('gamebounty')) {
    return { kind: 'gamebounty' }
  }
  if (iconUrl?.startsWith('https://')) {
    return { kind: 'remote', src: iconUrl }
  }
  return { kind: 'fallback' }
}
