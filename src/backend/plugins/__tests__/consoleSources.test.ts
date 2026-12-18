import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { builtinGameSources } from 'common/builtinGameSources'
import { PluginPacker } from '../pluginPacker'
import {
  detectPlatformFromTitleOrUrl,
  isConsolePlatform,
  platformLabel
} from 'common/externalPlatform'
import type { PluginManifest } from 'common/types/plugins'
import { NetworkGuard } from '../networkGuard'
import { romManifest, romPageUrl, romSource } from '../romSources'
import { parseWebsiteGames, websiteSource } from '../websiteSource'
import {
  ORBISPATCHES_SOURCE_ID,
  orbisPatchesCatalog,
  orbisPatchesDetails,
  orbisPatchesSearch
} from '../orbisPatchesApi'
import {
  checkWiiuDownloaderUpdates,
  compareReleaseTags,
  handleWiiuDownloaderAddonAction
} from '../wiiuDownloaderAddon'
import * as wiiuDownloaderApi from '../wiiuDownloaderApi'
import {
  RETROVAULT_SOURCE_ID,
  parseRetroVaultHtml,
  retroVaultSearch
} from '../retroVaultApi'
import {
  VIMM_SOURCE_ID,
  parseVimmListHtml,
  vimmBoxArtUrl,
  vimmCatalog,
  vimmSearch
} from '../vimmApi'
import * as sourceBrowserSession from '../sourceBrowserSession'
import { isPiratasDefaultStoreSource } from 'common/piratasSources'
import {
  WIIU_DOWNLOADER_SOURCE_ID,
  extractWiiuTitleId,
  parseWiiuBrewTitleDb,
  parseWiiuGoTitleDb,
  parseWiiuTmd,
  wiiuTitlePageUrl
} from '../wiiuDownloaderApi'
import { classifyIncomingDownload } from '../packageSniff'

describe('New console & multi-platform plugins (DLPSGame, Ziperto, ORBISPatches, WiiUDownloader)', () => {
  it('registers all four plugins separately in builtinGameSources and bundled plugins/', () => {
    const ids = builtinGameSources.map((s) => s.id)
    expect(ids).toContain('com.ghost.dlpsgame-source')
    expect(ids).toContain('com.ghost.ziperto-source')
    expect(ids).toContain(ORBISPATCHES_SOURCE_ID)
    expect(ids).toContain(WIIU_DOWNLOADER_SOURCE_ID)

    for (const [folder, expectedId] of [
      ['dlpsgame-source', 'com.ghost.dlpsgame-source'],
      ['ziperto-source', 'com.ghost.ziperto-source'],
      ['orbispatches-source', ORBISPATCHES_SOURCE_ID],
      ['wiiudownloader-source', WIIU_DOWNLOADER_SOURCE_ID]
    ]) {
      const dir = join(process.cwd(), 'plugins', folder)
      expect(existsSync(join(dir, 'plugin.json'))).toBe(true)
      expect(existsSync(join(dir, 'index.js'))).toBe(true)
      const manifest = PluginPacker.validateManifest(
        JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8'))
      )
      expect(manifest.id).toBe(expectedId)
      expect(manifest.type).toBe('game-source')
    }
  })

  it('scopes DLPSGame, Ziperto, and ORBISPatches ROM manifests and approved hosts', () => {
    expect(romSource('com.ghost.dlpsgame-source')).toBeDefined()
    expect(romSource('com.ghost.ziperto-source')).toBeDefined()
    expect(romSource(ORBISPATCHES_SOURCE_ID)).toBeDefined()

    expect(
      romPageUrl(ORBISPATCHES_SOURCE_ID, 'https://orbispatches.com/CUSA00207')
    ).toBe('https://orbispatches.com/CUSA00207')
    expect(
      NetworkGuard.validateUrl(
        'https://gs2.ww.prod.dl.playstation.net/gs2/ppkgo/prod/CUSA00207_00/patch.pkg',
        romManifest(ORBISPATCHES_SOURCE_ID)
      ).allowed
    ).toBe(true)
    expect(
      NetworkGuard.validateUrl(
        'https://akirabox.com/file/test.zip',
        romManifest('com.ghost.dlpsgame-source')
      ).allowed
    ).toBe(true)
    expect(
      NetworkGuard.validateUrl(
        'https://megaup.net/abc/game.7z',
        romManifest('com.ghost.ziperto-source')
      ).allowed
    ).toBe(true)
  })

  it('auto-detects all console platforms for DLPSGame and Ziperto cards', () => {
    const dlpsHtml = `
      <main>
        <article><h2 class="post-title"><a href="https://dlpsgame.com/god-of-war-ragnarok-ps5-iso/">God of War Ragnarok PS5</a></h2></article>
        <article><h2 class="post-title"><a href="https://dlpsgame.com/bloodborne-ps4-pkg/">Bloodborne PS4 FPKG</a></h2></article>
        <article><h2 class="post-title"><a href="https://dlpsgame.com/demons-souls-ps3-iso/">Demon's Souls PS3</a></h2></article>
        <article><h2 class="post-title"><a href="https://dlpsgame.com/persona-4-golden-ps-vita-vpk/">Persona 4 Golden PS Vita VPK</a></h2></article>
        <article><h2 class="post-title"><a href="https://dlpsgame.com/god-of-war-chains-of-olympus-psp-iso/">God of War Chains of Olympus PSP</a></h2></article>
      </main>
    `
    const dlpsManifest = {
      id: 'com.ghost.dlpsgame-source',
      name: 'DLPSGame',
      homepage: 'https://dlpsgame.com',
      permissions: ['network', 'game-sources'],
      allowedDomains: ['dlpsgame.com']
    } as PluginManifest

    const dlpsGames = parseWebsiteGames(
      dlpsHtml,
      'https://dlpsgame.com',
      { catalogPath: '/', platform: 'ps4' },
      dlpsManifest
    )
    expect(dlpsGames.map((g) => g.platform)).toEqual([
      'ps5',
      'ps4',
      'ps3',
      'psvita',
      'psp'
    ])

    const zipertoHtml = `
      <main>
        <article><h2 class="post-title"><a href="https://ziperto.com/pokemon-x-3ds-cia/">Pokemon X 3DS CIA</a></h2></article>
        <article><h2 class="post-title"><a href="https://ziperto.com/zelda-wind-waker-hd-wii-u-loadiine/">Zelda Wind Waker HD Wii U Loadiine</a></h2></article>
        <article><h2 class="post-title"><a href="https://ziperto.com/super-mario-sunshine-gamecube-iso/">Super Mario Sunshine GameCube</a></h2></article>
        <article><h2 class="post-title"><a href="https://ziperto.com/mario-kart-ds-nds-rom/">Mario Kart DS NDS</a></h2></article>
        <article><h2 class="post-title"><a href="https://ziperto.com/super-mario-wonder-switch-nsp/">Super Mario Bros Wonder Switch NSP</a></h2></article>
      </main>
    `
    const zipertoManifest = {
      id: 'com.ghost.ziperto-source',
      name: 'Ziperto',
      homepage: 'https://ziperto.com',
      permissions: ['network', 'game-sources'],
      allowedDomains: ['ziperto.com']
    } as PluginManifest

    const zipertoGames = parseWebsiteGames(
      zipertoHtml,
      'https://ziperto.com',
      { catalogPath: '/', platform: '3ds' },
      zipertoManifest
    )
    expect(zipertoGames.map((g) => g.platform)).toEqual([
      '3ds',
      'wiiu',
      'gc',
      'nds',
      'switch'
    ])

    expect(isConsolePlatform('ps5')).toBe(true)
    expect(isConsolePlatform('wiiu')).toBe(true)
    expect(isConsolePlatform('windows')).toBe(false)
    expect(platformLabel('psvita')).toBe('PS Vita')
    expect(
      detectPlatformFromTitleOrUrl('Mario Kart Wii WBFS', 'https://ziperto.com/mkw/', '3ds')
    ).toBe('wii')
  })

  it('ORBISPatches searches, lists catalog, and loads patch details via internal API', async () => {
    const orbisManifest = {
      id: ORBISPATCHES_SOURCE_ID,
      name: 'ORBISPatches',
      homepage: 'https://orbispatches.com',
      permissions: ['network', 'game-sources'],
      allowedDomains: ['orbispatches.com', 'cdn.orbispatches.com']
    } as PluginManifest

    const fetchSpy = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation((url) => {
        if (url.includes('/api/internal/search')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                success: true,
                results: [
                  {
                    titleid: 'CUSA00207',
                    name: 'Bloodborne™',
                    region: 'EU',
                    icon: 'https://cdn.orbispatches.com/titles/CUSA00207/icon0.webp'
                  }
                ]
              })
            )
          )
        }
        if (url.endsWith('/CUSA00207')) {
          return Promise.resolve(
            new Response(`
              <html>
                <head><meta property="og:image" content="https://cdn.orbispatches.com/titles/CUSA00207/icon0.webp" /></head>
                <body>
                  <h1>Bloodborne</h1>
                  <strong>Region</strong> EU
                  <div id="dynpatch" data-loadparams="{ 'titleid': 'CUSA00207', 'key': 'abcdef123456' }"></div>
                </body>
              </html>
            `)
          )
        }
        return Promise.resolve(new Response('<html></html>'))
      })

    const safeFetchSpy = jest
      .spyOn(NetworkGuard, 'safeFetch')
      .mockImplementation((url) => {
        if (url.includes('/api/internal/loadtitletiles')) {
          const payload = {
            success: true,
            titles: [
              {
                titleid: 'CUSA07674',
                name: 'Insurgency: Sandstorm',
                region: 'US',
                last_updated: '5 minutes ago',
                icon: 'https://cdn.orbispatches.com/titles/CUSA07674/icon0.webp'
              }
            ]
          }
          return Promise.resolve({
            ok: true,
            status: 200,
            statusText: 'OK',
            data: JSON.stringify(payload),
            json: () => payload
          })
        }
        if (url.includes('/api/internal/loadpatches')) {
          const payload = {
            success: true,
            patches: [
              {
                is_latest: true,
                version: '01.09',
                filesize: '8.7GB',
                required_firmware: '3.00',
                creation_date: '2015-12-10',
                changelog_preview: 'Improved game balance'
              }
            ]
          }
          return Promise.resolve({
            ok: true,
            status: 200,
            statusText: 'OK',
            data: JSON.stringify(payload),
            json: () => payload
          })
        }
        return Promise.resolve({
          ok: false,
          status: 404,
          statusText: 'Not Found',
          data: '',
          json: () => ({})
        })
      })

    try {
      const searchResults = await orbisPatchesSearch(
        orbisManifest,
        'https://orbispatches.com',
        'Bloodborne',
        AbortSignal.timeout(5000)
      )
      expect(searchResults).toHaveLength(1)
      expect(searchResults[0].platform).toBe('ps4')
      expect(searchResults[0].title).toContain('Bloodborne')
      expect(searchResults[0].title).toContain('CUSA00207')

      const catalog = await orbisPatchesCatalog(
        orbisManifest,
        'https://orbispatches.com',
        { page: 1 },
        AbortSignal.timeout(5000)
      )
      expect(catalog.games).toHaveLength(1)
      expect(catalog.games[0].title).toContain('Insurgency: Sandstorm')
      expect(catalog.totalEstimated).toBe(19560)

      const details = await orbisPatchesDetails(
        orbisManifest,
        'https://orbispatches.com',
        'https://orbispatches.com/CUSA00207',
        AbortSignal.timeout(5000)
      )
      expect(details.version).toBe('v01.09')
      expect(details.size).toBe('8.7GB')
      expect(details.platform).toBe('ps4')
      expect(details.description).toContain('Improved game balance')

      // Verify websiteSource delegates to ORBISPatches API
      const provider = websiteSource(orbisManifest, {
        catalogPath: '/',
        platform: 'ps4'
      })
      const viaProvider = await provider.search('Bloodborne')
      expect(viaProvider[0].id).toBe('https://orbispatches.com/CUSA00207')
    } finally {
      fetchSpy.mockRestore()
      safeFetchSpy.mockRestore()
    }
  })

  it('WiiUDownloader parses WiiUBrew & Go title DBs and Wii U TMD binary structure', () => {
    const sampleHtml = `
      <table>
        <tr>
          <td>00050000-1010EC00</td>
          <td>MARIO KART 8</td>
          <td>WUP-P-AMKE</td>
          <td>0001</td><td></td><td></td>
          <td>v1</td><td>USA</td><td>Yes</td>
        </tr>
        <tr>
          <td>0005000E-1010EC00</td>
          <td>MARIO KART 8</td>
          <td>WUP-P-AMKE</td>
          <td>0001</td><td></td><td></td>
          <td>v64</td><td>USA</td><td>Yes</td>
        </tr>
        <tr>
          <td>0005000C-1010EC00</td>
          <td>MARIO KART 8 DLC</td>
          <td>WUP-P-AMKE</td>
          <td>0001</td><td></td><td></td>
          <td>v16</td><td>USA</td><td>Yes</td>
        </tr>
      </table>
    `
    const parsedHtml = parseWiiuBrewTitleDb(sampleHtml)
    expect(parsedHtml).toHaveLength(3)
    expect(parsedHtml[0]).toMatchObject({
      titleId: '000500001010ec00',
      name: 'MARIO KART 8',
      productCode: 'WUP-P-AMKE',
      region: 'USA',
      version: 'v1',
      category: 'game',
      cdnAvailable: true
    })
    expect(parsedHtml[1].category).toBe('update')
    expect(parsedHtml[2].category).toBe('dlc')

    const sampleGo = `
      var titleEntry = []TitleEntry{
        {Name: "The Legend of Zelda: Breath of the Wild", TitleID: 0x00050000101c9400, Region: MCP_REGION_USA, Key: 0},
      }
    `
    const parsedGo = parseWiiuGoTitleDb(sampleGo)
    expect(parsedGo).toHaveLength(1)
    expect(parsedGo[0].titleId).toBe('00050000101c9400')
    expect(parsedGo[0].region).toBe('USA')

    expect(extractWiiuTitleId(wiiuTitlePageUrl('000500001010ec00'))).toBe(
      '000500001010ec00'
    )

    // Construct a minimal valid Wii U TMD v1 buffer with 1 hashed content (64 KiB)
    const buf = Buffer.alloc(0xb04 + 0x30 + 0x700)
    buf.writeUInt8(1, 0x180) // version = Wii U (1)
    Buffer.from('000500001010ec00', 'hex').copy(buf, 0x18c)
    buf.writeUInt16BE(64, 0x1dc) // titleVersion = 64
    buf.writeUInt16BE(1, 0x1de) // contentCount = 1
    buf.writeUInt32BE(0x0000000a, 0xb04) // content ID
    buf.writeUInt16BE(0, 0xb08) // index
    buf.writeUInt16BE(0x0003, 0xb0a) // type (encrypted + hashed)
    buf.writeBigUInt64BE(BigInt(65536), 0xb0c) // size = 64 KiB
    const tmd = parseWiiuTmd(buf)
    expect(tmd.version).toBe(1)
    expect(tmd.titleId).toBe('000500001010ec00')
    expect(tmd.titleVersion).toBe(64)
    expect(tmd.contentCount).toBe(1)
    expect(tmd.contents[0].id).toBe(0x0000000a)
    expect(tmd.totalDownloadBytes).toBe(65536 + 20)
  })

  it('accepts multi-platform ROM and patch extensions in packageSniff', () => {
    for (const file of [
      'EP9000-CUSA00207_00-BLOODBORNE-A0109.pkg',
      'Persona4Golden.vpk',
      'PokemonX.cia',
      'SuperMarioSunshine.rvz',
      'GodOfWar.iso',
      'ZeldaWWHD.wua',
      'Wonder.nup'
    ]) {
      const classified = classifyIncomingDownload(
        file,
        'application/octet-stream',
        50 * 1024 * 1024,
        true
      )
      expect('extension' in classified).toBe(true)
    }
  })

  it('WiiUDownloader addon checks GitHub releases, detects updates in manual mode, syncs, and restores previous', async () => {
    expect(compareReleaseTags('v3.3', 'v3.2')).toBe(1)
    expect(compareReleaseTags('v3.2', 'v3.2')).toBe(0)
    expect(compareReleaseTags('v3.1', 'v3.2')).toBe(-1)

    let releaseTag = 'v3.2'
    const fetchSpy = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              tag_name: releaseTag,
              published_at: '2026-11-10T12:00:00Z',
              html_url: `https://github.com/Xpl0itU/WiiUDownloader/releases/tag/${releaseTag}`
            })
          )
        )
      )
    const dbSpy = jest
      .spyOn(wiiuDownloaderApi, 'loadWiiuTitleDatabase')
      .mockResolvedValue([
        {
          titleId: '000500001010ec00',
          name: 'MARIO KART 8',
          region: 'USA',
          category: 'game',
          cdnAvailable: true
        },
        {
          titleId: '0005000e1010ec00',
          name: 'MARIO KART 8',
          region: 'USA',
          category: 'update',
          cdnAvailable: true
        }
      ])

    try {
      const initial = await checkWiiuDownloaderUpdates({ forceSync: true })
      expect(initial.installed).toBe('v3.2')
      expect(initial.latest).toBe('v3.2')
      expect(initial.totalTitles).toBe(2)
      expect(initial.gamesCount).toBe(1)
      expect(initial.updatesCount).toBe(1)
      expect(initial.updateAvailable).toBe(false)

      await handleWiiuDownloaderAddonAction({
        type: 'automatic',
        enabled: false
      })

      releaseTag = 'v3.3'
      const checked = await handleWiiuDownloaderAddonAction({ type: 'check' })
      expect(checked.success).toBe(true)
      expect(checked.state.updateAvailable).toBe(true)
      expect(checked.state.latest).toBe('v3.3')
      expect(checked.state.installed).toBe('v3.2')

      const synced = await handleWiiuDownloaderAddonAction({ type: 'sync' })
      expect(synced.success).toBe(true)
      expect(synced.state.installed).toBe('v3.3')
      expect(synced.state.previous).toBe('v3.2')
      expect(synced.state.updateAvailable).toBe(false)

      const restored = await handleWiiuDownloaderAddonAction({
        type: 'restore-previous'
      })
      expect(restored.success).toBe(true)
      expect(restored.state.installed).toBe('v3.2')
      expect(restored.state.updateAvailable).toBe(true)
    } finally {
      fetchSpy.mockRestore()
      dbSpy.mockRestore()
    }
  })

  it("registers RetroVault and Vimm's Lair in builtinGameSources, bundled plugins/, ROM_SOURCES, and Piratas defaults", () => {
    const ids = builtinGameSources.map((s) => s.id)
    expect(ids).toContain(RETROVAULT_SOURCE_ID)
    expect(ids).toContain(VIMM_SOURCE_ID)
    expect(romSource(RETROVAULT_SOURCE_ID)).toBeDefined()
    expect(romSource(VIMM_SOURCE_ID)).toBeDefined()
    expect(isPiratasDefaultStoreSource(RETROVAULT_SOURCE_ID, 'RetroVault')).toBe(
      true
    )
    expect(isPiratasDefaultStoreSource(VIMM_SOURCE_ID, "Vimm's Lair")).toBe(true)

    for (const [folder, expectedId] of [
      ['retrovault-source', RETROVAULT_SOURCE_ID],
      ['vimm-source', VIMM_SOURCE_ID]
    ]) {
      const dir = join(process.cwd(), 'plugins', folder)
      expect(existsSync(join(dir, 'plugin.json'))).toBe(true)
      expect(existsSync(join(dir, 'index.js'))).toBe(true)
      const manifest = PluginPacker.validateManifest(
        JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8'))
      )
      expect(manifest.id).toBe(expectedId)
      expect(manifest.type).toBe('game-source')
    }

    expect(
      NetworkGuard.validateUrl(
        'https://dl3.vimm.net/download/?mediaId=1234',
        romManifest(VIMM_SOURCE_ID)
      ).allowed
    ).toBe(true)
    expect(
      NetworkGuard.validateUrl(
        'https://dl.retrovault.ch/files/game.7z',
        romManifest(RETROVAULT_SOURCE_ID)
      ).allowed
    ).toBe(true)
  })

  it("Vimm's Lair searches, parses console/region/version/boxart, and browses catalog", async () => {
    const vimmManifest = {
      id: VIMM_SOURCE_ID,
      name: "Vimm's Lair",
      homepage: 'https://vimm.net',
      permissions: ['network', 'game-sources'],
      allowedDomains: ['vimm.net', 'dl.vimm.net']
    } as PluginManifest

    const searchHtml = `
      <table>
        <tr>
          <td>PS2</td>
          <td><a href="/vault/8415">God of War II</a></td>
          <td><img class="flag" title="USA"></td>
          <td>1.0</td>
        </tr>
        <tr>
          <td>GameCube</td>
          <td><a href="/vault/7560">Super Mario Sunshine</a></td>
          <td><img class="flag" title="Europe"></td>
          <td>1.1</td>
        </tr>
      </table>
    `
    const parsed = parseVimmListHtml(
      searchHtml,
      'https://vimm.net',
      vimmManifest
    )
    expect(parsed).toHaveLength(2)
    expect(parsed[0]).toMatchObject({
      title: 'God of War II',
      platform: 'ps2',
      version: 'v1.0',
      edition: 'USA',
      coverUrl: vimmBoxArtUrl('8415')
    })
    expect(parsed[1]).toMatchObject({
      title: 'Super Mario Sunshine',
      platform: 'gc',
      version: 'v1.1',
      edition: 'Europe'
    })

    const fetchSpy = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(() => Promise.resolve(new Response(searchHtml)))

    try {
      const searchRes = await vimmSearch(
        vimmManifest,
        'https://vimm.net',
        'God of War',
        AbortSignal.timeout(5000)
      )
      expect(searchRes).toHaveLength(2)

      const catalogRes = await vimmCatalog(
        vimmManifest,
        'https://vimm.net',
        { letter: 'G', page: 1 },
        AbortSignal.timeout(5000)
      )
      expect(catalogRes.games.length).toBeGreaterThan(0)
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('RetroVault parses ROM cards with platform detection and reads search via Electron session fallback', async () => {
    const rvManifest = {
      id: RETROVAULT_SOURCE_ID,
      name: 'RetroVault',
      homepage: 'https://retrovault.ch',
      permissions: ['network', 'game-sources'],
      allowedDomains: ['retrovault.ch', 'cdn.retrovault.ch']
    } as PluginManifest

    const html = `
      <main>
        <div class="rom-card">
          <span class="badge">PS3</span>
          <a href="/rom/gta-iv-c33">
            <img src="/uploads/gta4.jpg" />
            <h3>Grand Theft Auto IV</h3>
          </a>
          <span>10.5 GB</span>
        </div>
        <div class="rom-card">
          <a href="/console/xbox360">Xbox 360</a>
          <a href="/rom/forza-horizon-c33">
            <img src="/uploads/forza.jpg" />
            <h3>Forza Horizon</h3>
          </a>
        </div>
      </main>
    `
    const parsed = parseRetroVaultHtml(
      html,
      'https://retrovault.ch',
      rvManifest
    )
    expect(parsed).toHaveLength(2)
    expect(parsed[0]).toMatchObject({
      title: 'Grand Theft Auto IV',
      platform: 'ps3',
      size: '10.5 GB',
      coverUrl: 'https://retrovault.ch/uploads/gta4.jpg'
    })
    expect(parsed[1].platform).toBe('x360')

    const fetchSpy = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockResolvedValue(
        new Response('<html><script>fetch("/jsc-token")</script></html>', {
          status: 403
        })
      )
    const sessionSpy = jest
      .spyOn(sourceBrowserSession, 'readSourcePageInSession')
      .mockResolvedValue({ html })

    try {
      const results = await retroVaultSearch(
        rvManifest,
        'https://retrovault.ch',
        'gta',
        AbortSignal.timeout(5000)
      )
      expect(results).toHaveLength(2)
      expect(sessionSpy).toHaveBeenCalledTimes(1)
    } finally {
      fetchSpy.mockRestore()
      sessionSpy.mockRestore()
    }

    for (const file of ['SuperMarioWorld.sfc', 'PokemonEmerald.gba', 'Ocarina.z64', 'SonicAdventure.gdi']) {
      const classified = classifyIncomingDownload(
        file,
        'application/octet-stream',
        4 * 1024 * 1024,
        true
      )
      expect('extension' in classified).toBe(true)
    }
  })
})
