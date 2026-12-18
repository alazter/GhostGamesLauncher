import path from 'path'
import { recompInstallRoot, recompMoveRoot } from '../installRoot'

const win = path.win32
const run = (chosen: string | undefined, existing: string[] = []) =>
  recompInstallRoot(chosen, 'N:\\Alazter Games\\Recomps', {
    pathApi: win,
    exists: (target) =>
      existing.some((item) => item.toLowerCase() === target.toLowerCase())
  })

describe('recompInstallRoot', () => {
  it('keeps the configured folder when nothing is chosen', () => {
    expect(run(undefined)).toBe('N:\\Alazter Games\\Recomps')
    expect(run('  ')).toBe('N:\\Alazter Games\\Recomps')
  })

  it('keeps the configured folder on the same drive', () => {
    expect(run('N:\\Jogos')).toBe('N:\\Alazter Games\\Recomps')
  })

  it('creates Alazter Games\\Recomps on another drive', () => {
    expect(run('S:\\Alazter Games')).toBe('S:\\Alazter Games\\Recomps')
    expect(run('D:\\Jogos')).toBe('D:\\Alazter Games\\Recomps')
  })

  it('reuses an existing Recomps or Recomp folder', () => {
    expect(run('S:\\Outra', ['S:\\Alazter Games\\Recomps'])).toBe(
      'S:\\Alazter Games\\Recomps'
    )
    expect(run('S:\\Outra', ['S:\\Alazter Games\\Recomp'])).toBe(
      'S:\\Alazter Games\\Recomp'
    )
  })
})

describe('recompMoveRoot', () => {
  const move = (chosen: string | undefined, existing: string[] = []) =>
    recompMoveRoot(chosen, 'N:\\Alazter Games\\Recomps', {
      pathApi: win,
      exists: (target) =>
        existing.some((item) => item.toLowerCase() === target.toLowerCase())
    })

  it('sends a recomp moved to another drive into Alazter Games\\Recomps', () => {
    expect(move('S:\\Alazter Games')).toBe('S:\\Alazter Games\\Recomps')
    expect(move('E:\\Jogos')).toBe('E:\\Alazter Games\\Recomps')
  })

  it('reuses an existing Recomp folder on the drive', () => {
    expect(move('S:\\Alazter Games', ['S:\\Alazter Games\\Recomp'])).toBe(
      'S:\\Alazter Games\\Recomp'
    )
  })

  it('keeps a chosen folder that already is Recomps', () => {
    expect(move('S:\\Outros\\Recomps\\')).toBe('S:\\Outros\\Recomps\\')
  })

  it('uses the configured recomp folder on its own drive', () => {
    expect(move('N:\\Alazter Games')).toBe('N:\\Alazter Games\\Recomps')
  })

  it('returns empty when nothing is chosen', () => {
    expect(move('')).toBe('')
  })
})
