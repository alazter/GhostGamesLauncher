import { join } from 'path'
import { userDataPath } from 'backend/constants/paths'
import { PcgwSaveDatabaseStore } from './pcgwSaveDatabase'

let store: PcgwSaveDatabaseStore | undefined

/** Base do PCGamingWiki do Ghost, guardada em `<userData>/pcgamingwiki`. Criada no primeiro uso. */
export function pcgwSaveDatabase(): PcgwSaveDatabaseStore | undefined {
  // Nos testes automáticos não baixa nada da internet.
  if (process.env.NODE_ENV === 'test') return undefined
  store ??= new PcgwSaveDatabaseStore(join(userDataPath, 'pcgamingwiki'))
  return store
}
