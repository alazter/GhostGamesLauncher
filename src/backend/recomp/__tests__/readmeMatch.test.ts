import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { createHash } from 'crypto'
import { tmpdir } from 'os'
import { join } from 'path'
import { matchRom, requiredRomRegion, scanRomFolder } from '../roms'
import { normalizeCatalog } from '../catalog'
import type { RecompReadmeMatch } from 'common/types/recomp'

jest.mock('backend/logger', () => ({
  logInfo: () => undefined,
  logWarning: () => undefined,
  logError: () => undefined,
  logDebug: () => undefined,
  LogPrefix: {}
}))

const baseApp = {
  repo: 'dev/game',
  tag: 'v1.0.0',
  version: '1.0.0',
  systems: ['windows', 'linux'],
  assets: { windows: 'Game-*-Windows.zip' },
  files: {
    windows: { name: 'Game-v1.0.0-Windows.zip', sha256: 'ABC', scan: 'green' }
  }
}

describe('o detector escolhe a ROM com o que o README do projeto diz', () => {
  let folder: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ghost-readme-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  const entry = (romReadme?: RecompReadmeMatch) => {
    const found = normalizeCatalog({
      apps: [
        {
          ...baseApp,
          id: 'spaghettikart',
          name: 'SpaghettiKart',
          game: 'Mario Kart 64',
          origin: 'n64',
          needs: 'Your own copy of Mario Kart 64'
        }
      ]
    }).entries[0]
    return { ...found, romReadme }
  }

  it('entre USA e Europa, fica com a ROM cujo SHA-1 confere', async () => {
    const usa = Buffer.from('mario-kart-usa-rom')
    const eur = Buffer.from('mario-kart-europe-rom')
    writeFileSync(join(folder, 'Mario Kart 64 (Europe).z64'), eur)
    writeFileSync(join(folder, 'Mario Kart 64 (USA).z64'), usa)
    const sha1 = createHash('sha1').update(usa).digest('hex')
    const match = await matchRom(
      entry({
        ids: [],
        regions: ['usa'],
        hashes: [{ algo: 'sha1', value: sha1 }]
      }),
      await scanRomFolder(folder)
    )
    expect(match).toMatchObject({ method: 'dump', confidence: 1 })
    expect(match?.path).toContain('(USA)')
  })

  it('só a ROM errada na pasta: avisa que o hash não confere', async () => {
    writeFileSync(
      join(folder, 'Mario Kart 64 (Europe).z64'),
      Buffer.from('mario-kart-europe-rom')
    )
    const match = await matchRom(
      entry({
        ids: [],
        regions: [],
        hashes: [{ algo: 'sha1', value: 'a'.repeat(40) }]
      }),
      await scanRomFolder(folder)
    )
    expect(match?.unverified).toBe(true)
    expect(match?.warning).toMatch(/hash/)
  })

  it('a região do README vale quando o catálogo não cita nenhuma', () => {
    expect(
      requiredRomRegion({
        needs: 'Your own copy of Mario Kart 64',
        romReadme: { ids: [], regions: ['usa'], hashes: [] }
      })
    ).toBe('usa')
    expect(
      requiredRomRegion({
        needs: 'Your own copy of Mario Kart 64 (Europe)',
        romReadme: { ids: [], regions: ['usa'], hashes: [] }
      })
    ).toBe('eur')
  })

  it('região do README: a ROM USA vence a europeia pelo nome', async () => {
    writeFileSync(join(folder, 'Mario Kart 64 (Europe).z64'), Buffer.alloc(16))
    writeFileSync(join(folder, 'Mario Kart 64 (USA).z64'), Buffer.alloc(16))
    const match = await matchRom(
      entry({ ids: [], regions: ['usa'], hashes: [] }),
      await scanRomFolder(folder)
    )
    expect(match?.path).toContain('(USA)')
  })
})
