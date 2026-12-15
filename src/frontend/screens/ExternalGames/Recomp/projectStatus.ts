/**
 * Situação do projeto recomp como o RecompLauncher marca: arquivado ou encerrado (o desenvolvedor parou),
 * pausado ou concluído. Usado nos cards da busca, nos cards de fonte de download e nos detalhes do jogo.
 */
export type RecompProjectState = 'ended' | 'paused' | 'complete'

export interface RecompProjectFlag {
  state: RecompProjectState
  text: string
  /** Cor do selo: danger (encerrado), warn (pausado), ok (concluído). */
  tone: 'danger' | 'warn' | 'ok'
  title: string
}

export function recompProjectFlag(item: {
  archived?: boolean
  projectStatus?: RecompProjectState
  projectStatusNote?: string
}): RecompProjectFlag | undefined {
  const note = item.projectStatusNote ? ` ${item.projectStatusNote}` : ''
  if (item.archived || item.projectStatus === 'ended')
    return {
      state: 'ended',
      text: 'Projeto encerrado',
      tone: 'danger',
      title: `${item.archived ? 'O desenvolvedor arquivou este projeto' : 'O desenvolvedor parou de trabalhar neste projeto'}: não virão mais atualizações.${note}`
    }
  if (item.projectStatus === 'paused')
    return {
      state: 'paused',
      text: 'Projeto pausado',
      tone: 'warn',
      title: `O desenvolvimento está parado por enquanto: novas versões podem demorar ou não vir.${note}`
    }
  if (item.projectStatus === 'complete')
    return {
      state: 'complete',
      text: 'Projeto concluído',
      tone: 'ok',
      title: `O desenvolvedor considera o projeto pronto.${note}`
    }
  return undefined
}
