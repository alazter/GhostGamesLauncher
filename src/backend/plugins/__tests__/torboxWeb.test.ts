import { TorboxClient, TorboxRejectedError } from '../torboxClient'
import {
  decodeGameBountyMirror,
  extractMirrorLinks,
  rankMirrors
} from '../pcTorboxLinks'

jest.mock('electron', () => ({}))
jest.mock('backend/constants/paths', () => ({ userDataPath: '' }))
const originalFetch = global.fetch
afterEach(() => {
  global.fetch = originalFetch
})
const reply = (data: unknown, success = true) =>
  new Response(JSON.stringify({ success, data }))

describe('TorBox Web Download (cliente)', () => {
  it('envia o campo "link" e lê data.webdownload_id (string)', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(
        reply({ webdownload_id: '987654', hash: 'abc', auth_id: 'x' })
      )
    global.fetch = fetch
    const created = await new TorboxClient('secret').createWeb(
      'https://gofile.io/d/4dwlbd',
      new AbortController().signal
    )
    expect(created).toEqual({ id: 987654, hash: 'abc' })
    const [url, init] = fetch.mock.calls[0]
    expect(String(url)).toBe(
      'https://api.torbox.app/v1/api/webdl/createwebdownload'
    )
    expect(init.method).toBe('POST')
    expect((init.body as FormData).get('link')).toBe(
      'https://gofile.io/d/4dwlbd'
    )
  })

  it('recusa resposta sem identificador e propaga recusa do TorBox', async () => {
    global.fetch = jest.fn().mockResolvedValue(reply({}))
    await expect(
      new TorboxClient('s').createWeb(
        'https://gofile.io/d/x',
        new AbortController().signal
      )
    ).rejects.toThrow(/identificador/)
    global.fetch = jest.fn().mockResolvedValue(reply(null, false))
    await expect(
      new TorboxClient('s').createWeb(
        'https://gofile.io/d/x',
        new AbortController().signal
      )
    ).rejects.toBeInstanceOf(TorboxRejectedError)
  })

  it('pede o link com web_id e valida o CDN do TorBox', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(
        reply('https://store-021.weur.tb-cdn.io/dl/web/x.rar?token=t')
      )
    global.fetch = fetch
    await expect(
      new TorboxClient('secret').webLink(55, new AbortController().signal, 3)
    ).resolves.toContain('tb-cdn.io')
    const url = new URL(String(fetch.mock.calls[0][0]))
    expect(url.pathname).toBe('/v1/api/webdl/requestdl')
    expect(url.searchParams.get('web_id')).toBe('55')
    expect(url.searchParams.get('file_id')).toBe('3')
    global.fetch = jest.fn().mockResolvedValue(reply('https://evil.test/x.rar'))
    await expect(
      new TorboxClient('s').webLink(55, new AbortController().signal)
    ).rejects.toThrow(/não reconhecido/)
  })

  it('lê a lista de Web Downloads e as hospedagens suportadas', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      reply([
        {
          id: '7',
          progress: 0.5,
          download_state: 'downloading',
          download_finished: false,
          download_present: false,
          files: [],
          original_url: 'https://gofile.io/d/a'
        }
      ])
    )
    const [row] = await new TorboxClient('s').listWeb()
    expect(row.id).toBe(7)
    expect(row.original_url).toBe('https://gofile.io/d/a')
    global.fetch = jest.fn().mockResolvedValue(
      reply([
        { name: 'Gofile', domains: ['gofile.io'], status: true },
        {
          name: 'Pixeldrain',
          domains: ['https://www.pixeldrain.com/'],
          status: true
        },
        { name: 'Down', domains: ['down.example'], status: false }
      ])
    )
    expect((await new TorboxClient('s').webHosters()).sort()).toEqual([
      'gofile.io',
      'pixeldrain.com'
    ])
  })
})

describe('espelhos da página do jogo', () => {
  it('decodifica os links /api/dl do GameBounty (dados reais do Terraria)', () => {
    expect(
      decodeGameBountyMirror(
        '/api/dl/terraria/aHR0cHM6Ly9maWxlc3lhcmQuY29tL2YvNFhEbmR0aE1UTQ'
      )
    ).toBe('https://filesyard.com/f/4XDndthMTM')
    const html =
      '<a href="/api/dl/minecraft-dungeons/aHR0cHM6Ly9nb2ZpbGUuaW8vZC80ZHdsYmQ">Gofile</a>' +
      '<a href="/api/dl/terraria/aHR0cHM6Ly92aWtpbmdmaWxlLmNvbS9mL2hHN1o2WERMNm8">Viking</a><a href="/requests">req</a>'
    expect(extractMirrorLinks(html, 'https://gamebounty.st/x')).toEqual([
      'https://gofile.io/d/4dwlbd',
      'https://vikingfile.com/f/hG7Z6XDL6o',
      'https://gamebounty.st/requests'
    ])
  })

  it('mantém só hospedagens suportadas, fora do próprio site, na ordem de preferência', () => {
    const links = [
      'https://filesyard.com/f/1',
      'https://gamebounty.st/requests',
      'https://gofile.io/d/2',
      'https://store.steampowered.com/app/1',
      'https://datanodes.to/abc',
      'https://gofile.io/report/2'
    ]
    expect(rankMirrors(links, 'gamebounty.st')).toEqual([
      'https://gofile.io/d/2',
      'https://datanodes.to/abc',
      'https://filesyard.com/f/1'
    ])
    // Com a lista oficial da conta, só o que o TorBox aceita.
    expect(rankMirrors(links, 'gamebounty.st', ['gofile.io'])).toEqual([
      'https://gofile.io/d/2'
    ])
  })
})

it('converte espelhos do VikingFile para o domínio aceito pelo TorBox (Kryoto)', () => {
  const { canonicalMirror, extractMirrorLinks: extract } =
    jest.requireActual('../pcTorboxLinks')
  expect(canonicalMirror('https://vik1ngf1le.online/f/hG7Z6XDL6o')).toBe(
    'https://vikingfile.com/f/hG7Z6XDL6o'
  )
  expect(canonicalMirror('https://vik1ngfile.site/f/abc123/')).toBe(
    'https://vikingfile.com/f/abc123'
  )
  expect(canonicalMirror('https://gofile.io/d/x')).toBe('https://gofile.io/d/x')
  expect(
    extract(
      '<a href="https://vik1ngf1le.online/f/Q1w2">VikingFile</a>',
      'https://kryo.to/game/x'
    )
  ).toEqual(['https://vikingfile.com/f/Q1w2'])
})
