import type { WebsiteSourceConfig } from './types/plugins'

export const builtinGameSources: Array<{
  id: string
  name: string
  domain: string
  config: WebsiteSourceConfig
}> = [
  {
    id: 'com.ghost.ankergames-source',
    name: 'AnkerGames',
    domain: 'ankergames.net',
    config: {
      catalogPath: '/games-list',
      gamePathPrefix: '/game/',
      platform: 'windows'
    }
  },
  {
    id: 'com.ghost.online-fix-source',
    name: 'Online-Fix',
    domain: 'online-fix.me',
    config: { catalogPath: '/', platform: 'windows' }
  },
  {
    id: 'com.ghost.steamrip-source',
    name: 'SteamRIP',
    domain: 'steamrip.com',
    config: { catalogPath: '/', platform: 'windows' }
  },
  {
    id: 'com.ghost.nxbrew-source',
    name: 'NXBrew',
    domain: 'nxbrew.net',
    config: { catalogPath: '/', platform: 'switch' }
  },
  {
    id: 'com.ghost.nswgf-source',
    name: 'NSWGF',
    domain: 'nswgf.com',
    config: { catalogPath: '/', platform: 'switch' }
  },
  {
    id: 'com.ghost.romslab-source',
    name: 'RomsLab',
    domain: 'romslab.com',
    config: { catalogPath: '/', platform: 'switch' }
  },
  {
    id: 'com.ghost.gamebounty-source',
    name: 'GameBounty',
    domain: 'gamebounty.st',
    config: { catalogPath: '/', platform: 'windows' }
  },
  {
    id: 'com.ghost.zeigames-source',
    name: 'ZeiGames',
    domain: 'zeigames.com',
    config: {
      catalogPath: '/all-games/',
      gamePathPrefix: '/topic/',
      platform: 'windows'
    }
  },
  {
    id: 'com.ghost.kryo-source',
    name: 'Kryoto',
    domain: 'kryo.to',
    config: { catalogPath: '/', platform: 'windows' }
  },
  {
    id: 'com.ghost.astralgames-source',
    name: 'AstralGames',
    domain: 'astralgames.net',
    config: {
      catalogPath: '/all-games',
      gamePathPrefix: '/game/',
      platform: 'windows'
    }
  },
  {
    id: 'com.ghost.steamunderground-source',
    name: 'SteamUnderground',
    domain: 'steamunderground.net',
    config: { catalogPath: '/', platform: 'windows' }
  },
  {
    id: 'com.ghost.dlpsgame-source',
    name: 'DLPSGame',
    domain: 'dlpsgame.com',
    config: { catalogPath: '/', platform: 'ps4' }
  },
  {
    id: 'com.ghost.ziperto-source',
    name: 'Ziperto',
    domain: 'ziperto.com',
    config: { catalogPath: '/', platform: '3ds' }
  },
  {
    id: 'com.ghost.orbispatches-source',
    name: 'ORBISPatches',
    domain: 'orbispatches.com',
    config: { catalogPath: '/', platform: 'ps4' }
  },
  {
    id: 'com.ghost.wiiudownloader-source',
    name: 'WiiUDownloader',
    domain: 'github.com',
    config: { catalogPath: '/Xpl0itU/WiiUDownloader', platform: 'wiiu' }
  },
  {
    id: 'com.ghost.retrovault-source',
    name: 'RetroVault',
    domain: 'retrovault.ch',
    config: { catalogPath: '/roms', gamePathPrefix: '/rom/', platform: 'retro' }
  },
  {
    id: 'com.ghost.vimm-source',
    name: "Vimm's Lair",
    domain: 'vimm.net',
    config: {
      catalogPath: '/vault',
      gamePathPrefix: '/vault/',
      platform: 'retro'
    }
  }
]
