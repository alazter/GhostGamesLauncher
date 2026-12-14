import { join } from 'path'
import { fillPlaceholders, recompUserDirs } from '../manager'

describe('AppData de cada recomp dentro da pasta dele', () => {
  const install = join('N:', 'Recomps', 'Longshot')

  it('aponta Local, Roaming e Temp para recompdata', () => {
    expect(recompUserDirs(install)).toEqual({
      local: join(install, 'recompdata', 'local'),
      roaming: join(install, 'recompdata', 'roaming'),
      temp: join(install, 'recompdata', 'temp')
    })
  })

  it('{local} e {appdata} (saves) vão para a pasta do recomp', () => {
    expect(fillPlaceholders('{local}/Longshot', install)).toBe(
      `${join(install, 'recompdata', 'local')}/Longshot`
    )
    expect(fillPlaceholders('{appdata}/Longshot/saves', install)).toBe(
      `${join(install, 'recompdata', 'roaming')}/Longshot/saves`
    )
  })
})

describe('caminho de saves com curinga', () => {
  it('acha a pasta real de "user*/save"', async () => {
    const { mkdtempSync, mkdirSync, rmSync } = await import('fs')
    const { tmpdir } = await import('os')
    const { expandWildcard } = await import('../manager')
    const root = mkdtempSync(join(tmpdir(), 'ghost-wild-'))
    try {
      mkdirSync(join(root, 'user01', 'save'), { recursive: true })
      expect(await expandWildcard(join(root, 'user*', 'save'))).toBe(
        join(root, 'user01', 'save')
      )
      expect(await expandWildcard(join(root, 'nada*', 'save'))).toBeUndefined()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
