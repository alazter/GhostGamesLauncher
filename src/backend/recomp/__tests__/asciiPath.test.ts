import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'graceful-fs'
import { tmpdir } from 'os'
import { basename, join } from 'path'
import {
  asciiStageDirs,
  ensureAsciiPathForWindows,
  hasNonAscii,
  resolveAsciiStageRoot,
  sanitizeAsciiFilename
} from '../asciiPath'

describe('compatibilidade de caminhos não-ASCII para recomps no Windows', () => {
  let root: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ghost-ascii-path-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('detecta caracteres não-ASCII e sanitiza nomes preservando Title IDs, versões e extensão', () => {
    expect(hasNonAscii('T:\\roms\\ARMS [01009B500007C000][v0].nsp')).toBe(false)
    expect(
      hasNonAscii(
        'T:\\roms\\ARMS™ [01009B500007C800][v1245184][5.5.1][UPD].nsp'
      )
    ).toBe(true)
    expect(hasNonAscii('T:\\roms\\Pokémon Scarlet.nsp')).toBe(true)

    expect(
      sanitizeAsciiFilename(
        'ARMS™ [01009B500007C800][v1245184][5.5.1][UPD].nsp'
      )
    ).toBe('ARMS [01009B500007C800][v1245184][5.5.1][UPD].nsp')
    expect(
      sanitizeAsciiFilename('Pokémon™ Scarlet [0100A3D008C5C000].nsp')
    ).toBe('Pokemon Scarlet [0100A3D008C5C000].nsp')
    expect(sanitizeAsciiFilename('ゼルダの伝説.nsp')).toBe('input.nsp')
    expect(sanitizeAsciiFilename('CON.nsp')).toBe('input.nsp')
  })

  it('não faz staging para caminhos já ASCII ou fora do Windows', async () => {
    const installDir = join(root, 'ARMS Rearmed')
    const asciiFile = join(root, 'ARMS [01009B500007C000][v0].nsp')
    const unicodeFile = join(
      root,
      'ARMS™ [01009B500007C800][v1245184][5.5.1][UPD].nsp'
    )
    writeFileSync(asciiFile, 'base')
    writeFileSync(unicodeFile, 'update')

    const r1 = await ensureAsciiPathForWindows(asciiFile, {
      installDirectory: installDir,
      recompId: 'arms-rearmed',
      platform: 'win32'
    })
    expect(r1).toEqual({ path: asciiFile, staged: false })

    const r2 = await ensureAsciiPathForWindows(unicodeFile, {
      installDirectory: installDir,
      recompId: 'arms-rearmed',
      platform: 'linux'
    })
    expect(r2).toEqual({ path: unicodeFile, staged: false })
  })

  it('cria hard link no mesmo disco para ARMS™ update e reaproveita o cache na segunda chamada', async () => {
    const installDir = join(root, 'ARMS Rearmed')
    const src = join(
      root,
      'ARMS™ [01009B500007C800][v1245184][5.5.1][UPD].nsp'
    )
    writeFileSync(src, 'nsp-update-551')

    const first = await ensureAsciiPathForWindows(src, {
      installDirectory: installDir,
      recompId: 'arms-rearmed',
      platform: 'win32'
    })
    expect(first.staged).toBe(true)
    expect(first.method).toBe('hardlink')
    expect(hasNonAscii(first.path)).toBe(false)
    expect(basename(first.path)).toBe(
      'ARMS [01009B500007C800][v1245184][5.5.1][UPD].nsp'
    )
    expect(readFileSync(first.path, 'utf8')).toBe('nsp-update-551')
    expect(statSync(src).nlink).toBeGreaterThanOrEqual(2)
    // Original permanece intacto.
    expect(existsSync(src)).toBe(true)

    const second = await ensureAsciiPathForWindows(src, {
      installDirectory: installDir,
      recompId: 'arms-rearmed',
      platform: 'win32'
    })
    expect(second).toEqual({
      path: first.path,
      staged: true,
      method: 'cached'
    })
  })

  it('faz fallback para cópia persistente em cache quando hard link (EXDEV) e symlink (EPERM) falham entre discos', async () => {
    const installDir = join(root, 'ARMS Rearmed')
    const src = join(
      root,
      'ARMS™ [01009B500007C800][v1245184][5.5.1][UPD].nsp'
    )
    writeFileSync(src, 'nsp-cross-drive-551')

    const progressMessages: string[] = []
    const exdev = () =>
      Promise.reject(Object.assign(new Error('EXDEV'), { code: 'EXDEV' }))
    const eperm = () =>
      Promise.reject(Object.assign(new Error('EPERM'), { code: 'EPERM' }))

    const first = await ensureAsciiPathForWindows(src, {
      installDirectory: installDir,
      recompId: 'arms-rearmed',
      platform: 'win32',
      onProgress: (msg) => progressMessages.push(msg),
      fsOps: {
        link: exdev,
        symlink: eperm
      }
    })

    expect(first.staged).toBe(true)
    expect(first.method).toBe('copy')
    expect(hasNonAscii(first.path)).toBe(false)
    expect(readFileSync(first.path, 'utf8')).toBe('nsp-cross-drive-551')
    expect(progressMessages).toHaveLength(1)
    expect(existsSync(`${first.path}.part`)).toBe(false)

    // Segunda execução reaproveita o cache sem copiar novamente.
    const second = await ensureAsciiPathForWindows(src, {
      installDirectory: installDir,
      recompId: 'arms-rearmed',
      platform: 'win32',
      onProgress: (msg) => progressMessages.push(msg),
      fsOps: {
        link: exdev,
        symlink: eperm
      }
    })
    expect(second).toEqual({
      path: first.path,
      staged: true,
      method: 'cached'
    })
    expect(progressMessages).toHaveLength(1)
  })

  it('usa directory junction (0 bytes, sem admin) quando apenas a pasta pai tem acentos ou quando a entrada é uma pasta', async () => {
    const installDir = join(root, 'ARMS Rearmed')
    const accentedDir = join(root, 'Jogos Ação')
    mkdirSync(accentedDir, { recursive: true })
    const fileInAccentedDir = join(accentedDir, 'ARMS [01009B500007C000].nsp')
    writeFileSync(fileInAccentedDir, 'base-in-accented-folder')

    const fileResult = await ensureAsciiPathForWindows(fileInAccentedDir, {
      installDirectory: installDir,
      recompId: 'arms-rearmed',
      platform: 'win32'
    })
    expect(fileResult.staged).toBe(true)
    expect(fileResult.method).toBe('junction')
    expect(hasNonAscii(fileResult.path)).toBe(false)
    expect(readFileSync(fileResult.path, 'utf8')).toBe(
      'base-in-accented-folder'
    )

    const dirResult = await ensureAsciiPathForWindows(accentedDir, {
      installDirectory: installDir,
      recompId: 'arms-rearmed',
      platform: 'win32'
    })
    expect(dirResult.staged).toBe(true)
    expect(dirResult.method).toBe('junction')
    expect(hasNonAscii(dirResult.path)).toBe(false)
    expect(
      readFileSync(join(dirResult.path, 'ARMS [01009B500007C000].nsp'), 'utf8')
    ).toBe('base-in-accented-folder')
  })

  it('usa pasta irmã .ghost-recomp-inputs/<id> quando a própria pasta de instalação tem acentos', () => {
    const accentedInstall = join(root, 'Pokémon Scarlet')
    const stageRoot = resolveAsciiStageRoot(accentedInstall, 'poke-scarlet')
    expect(stageRoot).toBeDefined()
    expect(hasNonAscii(stageRoot!)).toBe(false)
    expect(stageRoot).toContain('.ghost-recomp-inputs')
    expect(asciiStageDirs(accentedInstall, 'poke-scarlet')).toContain(
      stageRoot!
    )
  })

  it('limpa arquivo .part e lança mensagem clara em português se faltar espaço em disco (ENOSPC)', async () => {
    const installDir = join(root, 'ARMS Rearmed')
    const src = join(root, 'ARMS™ [01009B500007C800].nsp')
    writeFileSync(src, 'update')

    await expect(
      ensureAsciiPathForWindows(src, {
        installDirectory: installDir,
        recompId: 'arms-rearmed',
        platform: 'win32',
        fsOps: {
          link: () =>
            Promise.reject(
              Object.assign(new Error('EXDEV'), { code: 'EXDEV' })
            ),
          symlink: () =>
            Promise.reject(
              Object.assign(new Error('EPERM'), { code: 'EPERM' })
            ),
          copyFile: () =>
            Promise.reject(
              Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
            )
        }
      })
    ).rejects.toThrow(/Sem espaço em disco/i)
  })
})
