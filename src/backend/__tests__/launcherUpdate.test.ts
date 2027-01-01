import { app } from 'electron'
import { axiosClient, getLatestReleases } from 'backend/utils'
import {
  isNewerExecutable,
  versionFromExecutable
} from 'backend/launcherShortcuts'
import { parseReleasesFeed } from 'backend/utils/launcherReleases'

jest.mock('electron')
jest.mock('../logger')
jest.mock('../dialog/dialog')

const entry = (tag: string) => `<entry>
  <updated>2026-12-31T21:29:35Z</updated>
  <link rel="alternate" type="text/html" href="https://github.com/alazter/GhostGamesLauncher/releases/tag/${tag}"/>
  <title>Ghost ${tag}</title>
  <content type="html">&lt;h2&gt;Notas &amp;amp; ajustes&lt;/h2&gt;</content>
</entry>`
const feed = `<feed>${entry('engines-scrapling-0.5.4')}${entry('v0.5.8-beta')}${entry('v0.5.7-beta')}</feed>`
const assets = `
<a href="/alazter/GhostGamesLauncher/releases/download/v0.5.8-beta/Ghost.Games.Launcher-0.5.8-beta-Portable-x64.exe">
<a href="/outro/repo/releases/download/v1/x.exe">
<a href="/alazter/GhostGamesLauncher/archive/refs/tags/v0.5.8-beta.zip">`

describe('launcher update check', () => {
  afterEach(() => jest.restoreAllMocks())

  const mockRateLimitedApi = () =>
    jest.spyOn(axiosClient, 'get').mockImplementation(async (url) => {
      if (url.includes('api.github.com')) throw new Error('status code 403')
      return { data: url.endsWith('.atom') ? feed : assets }
    })

  test('finds the update when the GitHub API is rate limited', async () => {
    mockRateLimitedApi()
    jest.spyOn(app, 'getVersion').mockReturnValue('0.5.7-beta')

    const releases = await getLatestReleases()
    expect(releases).toHaveLength(1)
    expect(releases[0]).toMatchObject({
      tag_name: 'v0.5.8-beta',
      type: 'stable',
      body: '<h2>Notas &amp; ajustes</h2>',
      assets: [
        {
          name: 'Ghost.Games.Launcher-0.5.8-beta-Portable-x64.exe',
          browser_download_url:
            'https://github.com/alazter/GhostGamesLauncher/releases/download/v0.5.8-beta/Ghost.Games.Launcher-0.5.8-beta-Portable-x64.exe'
        }
      ]
    })
  })

  test('reports up to date only after a successful check', async () => {
    mockRateLimitedApi()
    jest.spyOn(app, 'getVersion').mockReturnValue('0.5.8-beta')
    await expect(getLatestReleases(true)).resolves.toEqual([])

    jest.spyOn(axiosClient, 'get').mockRejectedValue(new Error('offline'))
    await expect(getLatestReleases(true)).rejects.toThrow('offline')
    await expect(getLatestReleases()).resolves.toEqual([])
  })

  test('ignores releases that are not the launcher', () => {
    expect(parseReleasesFeed(feed).map((r) => r.tag_name)).toEqual([
      'v0.5.8-beta',
      'v0.5.7-beta'
    ])
  })

  test('compares portable executables by version', () => {
    const v049 =
      'T:\\Downloads\\Ghost.Games.Launcher-0.4.9-beta-Portable-x64.exe'
    const v058 = 'C:\\x\\Ghost Games Launcher-0.5.8-beta-Portable-x64.exe'
    expect(versionFromExecutable(v058)).toBe('0.5.8-beta')
    expect(isNewerExecutable(v058, v049)).toBe(true)
    expect(isNewerExecutable(v049, v058)).toBe(false)
    expect(isNewerExecutable('C:\\Ghost Games Launcher.exe', v049)).toBe(false)
  })
})
