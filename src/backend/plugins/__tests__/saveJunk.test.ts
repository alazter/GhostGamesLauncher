import { isNotSaveFile } from '../externalFiles'

describe('backup de saves leva só arquivos de save', () => {
  it.each([
    'Player.log',
    'Player-prev.log',
    'com.unity.addressables/catalog.json',
    'dkctf/country-box.exe',
    'dkctf/country-box.exe.map',
    'dkctf/build/main.o',
    'dkctf/shader-cache/abc.spv',
    'dkctf/driver-cache/GLCache/x/y.bin',
    'dkctf/pipeline-cache.bin',
    'dkctf/shader-programs.bin',
    'dkctf/.ninja_deps',
    'Crashpad/reports/1.dmp',
    'Logs/Stalker2.log',
    'CrashReportClient/x.ini',
    'cache/textures.dat',
    'Saved/.longshot.lock'
  ])('deixa de fora %s', (path) => expect(isNotSaveFile(path)).toBe(true))

  it.each([
    'dkctf/profile/save/c0a9/save.bin',
    'MySavedGames.mod/Jogo salvo 1.saved/town/lot.import',
    'Saves/76561197960271872/Shaftesbury 2.cok',
    'STEAM/SaveGames/Data/7DF8.sav',
    'device_save/main.dat',
    'settings.ini',
    'EA/profiles/1/saved_worlds/Monte Castello/game_state',
    'save-backup/20261207-103318-541/Play/account.sav'
  ])('mantém %s', (path) => expect(isNotSaveFile(path)).toBe(false))
})
