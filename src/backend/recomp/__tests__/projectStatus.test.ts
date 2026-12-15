import { recompProjectFlag } from '../../../frontend/screens/ExternalGames/Recomp/projectStatus'

describe('recompProjectFlag', () => {
  it('marca arquivado e encerrado como "Projeto encerrado"', () => {
    expect(recompProjectFlag({ archived: true })?.text).toBe(
      'Projeto encerrado'
    )
    const ended = recompProjectFlag({
      projectStatus: 'ended',
      projectStatusNote: 'The developer moved on.'
    })
    expect(ended?.tone).toBe('danger')
    expect(ended?.title).toContain('The developer moved on.')
  })

  it('marca pausado e concluído', () => {
    expect(recompProjectFlag({ projectStatus: 'paused' })?.text).toBe(
      'Projeto pausado'
    )
    expect(recompProjectFlag({ projectStatus: 'complete' })?.tone).toBe('ok')
  })

  it('projeto ativo não ganha selo', () => {
    expect(recompProjectFlag({})).toBeUndefined()
  })
})
