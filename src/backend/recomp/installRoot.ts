import { existsSync } from 'graceful-fs'
import path from 'path'

/**
 * Pasta-raiz dos recomps no HD escolhido em "Instalar em" (Buscar Jogos → detalhes do recomp).
 * Regra do Anderson: no HD escolhido os recomps ficam em `<HD>\Alazter Games\Recomps\<jogo>`.
 * - HD igual ao da pasta de recomps configurada: usa a pasta configurada (comportamento antigo).
 * - Já existe `Recomps` (ou `Recomp`) dentro de `Alazter Games`: usa a que existe.
 * - Senão cria `Alazter Games` (se faltar) e `Recomps` dentro dela, na hora da instalação.
 */
export function recompInstallRoot(
  chosen: string | undefined,
  configured: string,
  options: {
    exists?: (target: string) => boolean
    pathApi?: typeof path
  } = {}
): string {
  const p = options.pathApi || path
  const exists = options.exists || existsSync
  const picked = (chosen || '').trim()
  if (!picked) return configured
  const drive = p.parse(p.resolve(picked)).root
  if (!drive) return configured
  const sameDrive = (a: string, b: string) =>
    a.replace(/[\\/]+$/, '').toLowerCase() ===
    b.replace(/[\\/]+$/, '').toLowerCase()
  if (configured && sameDrive(p.parse(p.resolve(configured)).root, drive))
    return configured
  const alazter = p.join(drive, 'Alazter Games')
  for (const name of ['Recomps', 'Recomp']) {
    const folder = p.join(alazter, name)
    if (exists(folder)) return folder
  }
  return p.join(alazter, 'Recomps')
}

/**
 * Pasta-mãe para onde um recomp vai em "Mover Pasta de Instalação".
 * Regra do Anderson: todo recomp movido fica em `<HD>\Alazter Games\Recomps\<jogo>`.
 * - Pasta escolhida já é `Recomps` (ou `Recomp`): usa ela como está.
 * - Senão segue a mesma regra da instalação (`recompInstallRoot`): pasta configurada no mesmo HD,
 *   `Recomps`/`Recomp` existente em `Alazter Games`, ou cria `Alazter Games\Recomps`.
 */
export function recompMoveRoot(
  chosen: string | undefined,
  configured: string,
  options: {
    exists?: (target: string) => boolean
    pathApi?: typeof path
  } = {}
): string {
  const p = options.pathApi || path
  const picked = (chosen || '').trim()
  if (!picked) return picked
  const base = p.basename(picked.replace(/[\\/]+$/, '')).toLowerCase()
  if (base === 'recomps' || base === 'recomp') return picked
  return recompInstallRoot(picked, configured, options)
}
