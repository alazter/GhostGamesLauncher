import { readdir } from 'fs/promises'
import { join, relative } from 'path'

/**
 * Todos os caminhos dentro de `folder` (arquivos e pastas), relativos a ela: o mesmo resultado, na mesma ordem,
 * de `readdir(folder, { recursive: true })`.
 *
 * Sem `withFileTypes`, o Node faz uma consulta síncrona ao disco por item para saber se é pasta. Numa pasta de ROMs
 * com 110 mil itens isso custava ~13 s de processador no processo principal, contra ~1,2 s assim.
 */
export async function listFolderRecursive(folder: string): Promise<string[]> {
  const items = await readdir(folder, { recursive: true, withFileTypes: true })
  return items.map((item) => relative(folder, join(item.parentPath, item.name)))
}
