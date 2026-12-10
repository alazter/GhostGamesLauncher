import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { openLocalBackup, writeLocalBackup } from '../backupFile'
import {
  collectFilePacks,
  relocateCustomCover,
  restoreFilePack
} from '../filePacks'

jest.mock('../../constants/paths', () => {
  const path = jest.requireActual<typeof import('path')>('path')
  return {
    get userDataPath() {
      return process.env.GHOST_TEST_USERDATA
    },
    get appFolder() {
      return process.env.GHOST_TEST_USERDATA
    },
    get gamesConfigPath() {
      return path.join(process.env.GHOST_TEST_USERDATA!, 'GamesConfig')
    }
  }
})

let userData: string
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'ghost-packs-'))
  process.env.GHOST_TEST_USERDATA = userData
})
afterEach(() => rmSync(userData, { recursive: true, force: true }))

function write(relative: string, content: string) {
  const full = join(userData, ...relative.split('/'))
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, content)
}

it('backs up covers, game configs, recomp settings, source addresses and plugins', async () => {
  write('custom-covers/abc_cover.png', 'png')
  write('GamesConfig/abc.json', '{"wine":1}')
  write('recomp/state.json', '{"settings":{}}')
  write('recomp/catalog.json', 'downloaded again')
  write('recomp/state.json.tmp', 'partial')
  write('source-addresses.json', '{"anker":{}}')
  write('plugins/com.ghost.iptv/manifest.json', '{"id":"iptv"}')
  write('nuvio_addon_state.json', '{"installed":"0.1.42-alpha"}')

  const packs = collectFilePacks()
  expect(
    Object.fromEntries(
      packs.map((pack) => [pack.id, pack.files.map((f) => f.relativePath)])
    )
  ).toEqual({
    'custom-covers': ['abc_cover.png'],
    'games-config': ['abc.json'],
    recomp: ['state.json'],
    'source-addresses': ['source-addresses.json'],
    plugins: ['com.ghost.iptv/manifest.json'],
    'plugin-updates': ['nuvio_addon_state.json']
  })

  const file = join(tmpdir(), `ghost-packs-${Date.now()}.zip`)
  try {
    await writeLocalBackup(file, { filePacks: packs })
    // Outro PC: nada disso existe, exceto um plugin já instalado (mais novo).
    for (const folder of [
      'custom-covers',
      'GamesConfig',
      'recomp',
      'plugins',
      'source-addresses.json'
    ])
      rmSync(join(userData, folder), { recursive: true, force: true })
    write('plugins/com.ghost.iptv/manifest.json', '{"id":"iptv","v":2}')
    write('recomp/catalog.json', 'local catalog')

    const opened = await openLocalBackup(file)
    for (const pack of opened.backupData.filePacks)
      await restoreFilePack(pack, (target, skip) =>
        opened.restorePack!(pack, target, skip)
      )
    const read = (relative: string) =>
      readFileSync(join(userData, ...relative.split('/')), 'utf8')
    expect(read('custom-covers/abc_cover.png')).toBe('png')
    expect(read('GamesConfig/abc.json')).toBe('{"wine":1}')
    expect(read('recomp/state.json')).toBe('{"settings":{}}')
    expect(read('recomp/catalog.json')).toBe('local catalog')
    expect(read('source-addresses.json')).toBe('{"anker":{}}')
    expect(read('plugins/com.ghost.iptv/manifest.json')).toBe(
      '{"id":"iptv","v":2}'
    )
  } finally {
    rmSync(file, { force: true })
  }
})

it('restores a plugin that is not installed yet, with all its files', async () => {
  write('plugins/com.ghost.a/manifest.json', 'a')
  write('plugins/com.ghost.a/dist/index.js', 'code')
  const packs = collectFilePacks()
  const file = join(tmpdir(), `ghost-plugins-${Date.now()}.zip`)
  try {
    await writeLocalBackup(file, { filePacks: packs })
    rmSync(join(userData, 'plugins'), { recursive: true, force: true })
    const opened = await openLocalBackup(file)
    const plugins = opened.backupData.filePacks.find(
      (pack: { id: string }) => pack.id === 'plugins'
    )
    expect(
      await restoreFilePack(plugins, (target, skip) =>
        opened.restorePack!(plugins, target, skip)
      )
    ).toEqual({ files: 2, replaced: [] })
    expect(
      existsSync(join(userData, 'plugins', 'com.ghost.a', 'dist', 'index.js'))
    ).toBe(true)
  } finally {
    rmSync(file, { force: true })
  }
})

it('replaces an installed plugin only with a newer version from the backup', async () => {
  write('plugins/com.ghost.new/plugin.json', '{"version":"0.1.42-alpha"}')
  write('plugins/com.ghost.old/plugin.json', '{"version":"1.0.0"}')
  const packs = collectFilePacks()
  expect(packs[0].versions).toEqual({
    'com.ghost.new': '0.1.42-alpha',
    'com.ghost.old': '1.0.0'
  })
  const file = join(tmpdir(), `ghost-versions-${Date.now()}.zip`)
  try {
    await writeLocalBackup(file, { filePacks: packs })
    // Este PC: um mais velho (o embutido no Ghost) e um mais novo.
    write('plugins/com.ghost.new/plugin.json', '{"version":"0.1.32-alpha"}')
    write('plugins/com.ghost.old/plugin.json', '{"version":"2.0.0"}')
    const opened = await openLocalBackup(file)
    const plugins = opened.backupData.filePacks[0]
    expect(
      await restoreFilePack(plugins, (target, skip) =>
        opened.restorePack!(plugins, target, skip)
      )
    ).toEqual({ files: 1, replaced: ['com.ghost.new'] })
    const read = (relative: string) =>
      readFileSync(join(userData, ...relative.split('/')), 'utf8')
    expect(read('plugins/com.ghost.new/plugin.json')).toContain('0.1.42')
    expect(read('plugins/com.ghost.old/plugin.json')).toContain('2.0.0')
  } finally {
    rmSync(file, { force: true })
  }
})

it('changes the cloud name of a pack only when its files change', () => {
  write('GamesConfig/abc.json', '1')
  const before = collectFilePacks()[0].zip
  expect(collectFilePacks()[0].zip).toBe(before)
  write('GamesConfig/abc.json', '12')
  expect(collectFilePacks()[0].zip).not.toBe(before)
})

it('points custom covers from another PC to this one', () => {
  expect(
    relocateCustomCover(
      'C:\\Users\\other\\AppData\\Roaming\\ghost\\custom-covers\\x_cover.jpg'
    )
  ).toBe(join(userData, 'custom-covers', 'x_cover.jpg'))
  expect(relocateCustomCover('https://cdn.example/custom-covers/x.jpg')).toBe(
    'https://cdn.example/custom-covers/x.jpg'
  )
  expect(relocateCustomCover(3)).toBe(3)
})
