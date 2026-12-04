/** Torrent (Anker/Online-Fix) ou Web Download de espelho (fontes PC) — ambos pelo TorBox. */
export function isTorboxTransport(transport?: string): boolean {
  return transport === 'torbox' || transport === 'torbox-web'
}
