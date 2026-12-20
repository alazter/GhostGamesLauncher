import {
  PcgwSaveDatabaseStore,
  findGameInIndex,
  parseLudusaviManifest,
  pcgwFolderCandidates,
  resolvePcgwPath,
  type PcgwPathEnv,
  type PcgwSaveDatabase
} from '../pcgwSaveDatabase'
import { discoverSavePathForGame } from '../piratasSaveKnowledge'
import { existsSync } from 'fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

// Trecho no formato real do manifesto do Ludusavi (dados do PCGamingWiki).
const MANIFEST = `
Grand Theft Auto V:
  files:
    "<winDocuments>/Rockstar Games/GTA V/Profiles/<storeUserId>":
      tags:
        - save
      when:
        - os: windows
    "<winDocuments>/Rockstar Games/GTA V/settings.xml":
      tags:
        - config
      when:
        - os: windows
  id:
    steamExtra:
      - 362003
  installDir:
    Grand Theft Auto V: {}
  steam:
    id: 271590
"Hollow Knight":
  files:
    "<home>/AppData/LocalLow/Team Cherry/Hollow Knight/*.dat":
      tags:
        - save
    "<xdgConfig>/unity3d/Team Cherry/Hollow Knight/*.dat":
      tags:
        - save
      when:
        - os: linux
  steam:
    id: 367520
Stardew Valley:
  files:
    "<winAppData>/StardewValley/Saves":
      tags:
        - save
      when:
        - os: windows
          store: steam
GTA 5:
  alias: Grand Theft Auto V
Only Config Game:
  files:
    "<winAppData>/OnlyConfig/settings.ini":
      tags:
        - config
`

function envFor(home: string, gameDir?: string): PcgwPathEnv {
  return {
    home,
    appData: join(home, 'AppData', 'Roaming'),
    localAppData: join(home, 'AppData', 'Local'),
    localLow: join(home, 'AppData', 'LocalLow'),
    documents: [join(home, 'Documents')],
    publicDir: join(home, 'Public'),
    programData: join(home, 'ProgramData'),
    winDir: join(home, 'Windows'),
    userName: 'tester',
    gameDir
  }
}

describe('PCGamingWiki save database', () => {
  const index = parseLudusaviManifest(MANIFEST)

  test('keeps only Windows save locations and resolves aliases', () => {
    const names = index.games.map((g) => g.n)
    expect(names).toEqual([
      'Grand Theft Auto V',
      'Hollow Knight',
      'Stardew Valley',
      'GTA 5'
    ])
    const gta = index.games[0]
    expect(gta.p).toEqual([
      '<winDocuments>/Rockstar Games/GTA V/Profiles/<storeUserId>'
    ])
    expect(gta.s?.sort()).toEqual([271590, 362003])
    expect(index.games[1].p).toHaveLength(1)
    expect(index.games[3].p).toEqual(gta.p)
  })

  test('finds games by Steam AppID, release title or install folder', () => {
    expect(findGameInIndex(index, { title: '???', steamAppId: '271590' })?.n).toBe(
      'Grand Theft Auto V'
    )
    expect(findGameInIndex(index, { title: 'Stardew.Valley.v1.6.9-P2P' })?.n).toBe(
      'Stardew Valley'
    )
    expect(
      findGameInIndex(index, {
        title: 'GTAV Repack',
        directory: 'S:\\Jogos\\Grand Theft Auto V'
      })?.n
    ).toBe('Grand Theft Auto V')
    expect(findGameInIndex(index, { title: 'Unknown Game' })).toBeUndefined()
  })

  test('cuts paths at the first wildcard and never returns broad folders', () => {
    const home = join(tmpdir(), 'pcgw-fake-home')
    const env = envFor(home, join(home, 'Games', 'HK'))
    expect(
      resolvePcgwPath('<winDocuments>/Rockstar Games/GTA V/Profiles/<storeUserId>', env)
    ).toEqual([join(home, 'Documents', 'Rockstar Games', 'GTA V', 'Profiles')])
    expect(resolvePcgwPath('<winLocalAppData>Path/Packages/x', env)).toEqual([])
    expect(
      pcgwFolderCandidates({ n: 'X', p: ['<base>/*.sav', '<winDocuments>/*'] }, env)
    ).toEqual([])
  })

  describe('with a temporary home', () => {
    let home: string
    let gameDir: string

    beforeEach(async () => {
      home = await mkdtemp(join(tmpdir(), 'ghost-pcgw-home-'))
      gameDir = await mkdtemp(join(tmpdir(), 'ghost-pcgw-game-'))
    })

    afterEach(async () => {
      await rm(home, { recursive: true, force: true })
      await rm(gameDir, { recursive: true, force: true })
    })

    const database: PcgwSaveDatabase = {
      lookup: async (query) => findGameInIndex(index, query)
    }

    test('discoverSavePathForGame uses the PCGamingWiki location with saves', async () => {
      const profiles = join(home, 'Documents', 'Rockstar Games', 'GTA V', 'Profiles')
      await mkdir(join(profiles, 'ABCD1234'), { recursive: true })
      await writeFile(join(profiles, 'ABCD1234', 'SGTA50000'), 'save')
      await writeFile(join(gameDir, 'steam_appid.txt'), '271590')
      const result = await discoverSavePathForGame({
        appName: 'external-gtav',
        title: 'GTA V Premium',
        directory: gameDir,
        executable: join(gameDir, 'PlayGTAV.exe'),
        homeDir: home,
        savesDatabase: database
      })
      expect(result.path).toBe(profiles)
      expect(result.detectionType).toBe('pcgamingwiki')
      expect(result.details).toContain('Grand Theft Auto V')
      expect(result.hasFiles).toBe(true)
    })

    test('without saves yet, the wiki location replaces the guessed path', async () => {
      const result = await discoverSavePathForGame({
        appName: 'external-stardew',
        title: 'Stardew Valley',
        directory: gameDir,
        homeDir: home,
        savesDatabase: database
      })
      expect(result.path).toBe(join(home, 'AppData', 'Roaming', 'StardewValley', 'Saves'))
      expect(result.guessed).toBeFalsy()
      expect(result.hasFiles).toBe(false)
    })

    test('works without the database (offline and first run)', async () => {
      const result = await discoverSavePathForGame({
        appName: 'external-stardew',
        title: 'Stardew Valley',
        directory: gameDir,
        homeDir: home,
        savesDatabase: {
          lookup: async () => {
            throw new Error('offline')
          }
        }
      })
      expect(result.detectionType).not.toBe('pcgamingwiki')
    })

    test('store downloads once, keeps the index and honours ETag', async () => {
      const folder = join(home, 'pcgamingwiki')
      const big = Array.from(
        { length: 1001 },
        (_, i) => `Game ${i}:\n  files:\n    "<winAppData>/Game${i}/Saves":\n      tags:\n        - save\n`
      ).join('')
      let now = 1_000_000
      const calls: Array<Record<string, string>> = []
      const fetcher = async (
        _url: string,
        init: { headers: Record<string, string> }
      ) => {
        calls.push(init.headers)
        const notModified = Boolean(init.headers['If-None-Match'])
        return {
          status: notModified ? 304 : 200,
          headers: { get: (name: string) => (name === 'etag' ? '"v1"' : null) },
          text: async () => MANIFEST + big
        }
      }
      const store = new PcgwSaveDatabaseStore(folder, fetcher, () => now)
      expect((await store.lookup({ title: 'Hollow Knight' }))?.n).toBe('Hollow Knight')
      expect(existsSync(join(folder, 'save-index.json'))).toBe(true)
      expect(JSON.parse(await readFile(join(folder, 'meta.json'), 'utf8')).etag).toBe('"v1"')

      // Dentro da semana: nada de rede.
      await store.refresh()
      expect(calls).toHaveLength(1)

      // Depois da semana: pergunta com ETag e recebe 304.
      now += 8 * 24 * 60 * 60 * 1000
      await store.refresh()
      expect(calls).toHaveLength(2)
      expect(calls[1]['If-None-Match']).toBe('"v1"')

      // Um Ghost novo lê o índice do disco, mesmo offline.
      const offline = new PcgwSaveDatabaseStore(
        folder,
        async () => {
          throw new Error('offline')
        },
        () => now
      )
      expect((await offline.lookup({ title: 'Stardew Valley' }))?.n).toBe('Stardew Valley')
    })
  })
})
