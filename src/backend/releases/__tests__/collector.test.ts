jest.mock('../engines', () => ({
  obscuraReleasePage: jest.fn(),
  scraplingReleasePage: jest.fn(),
  isChallengeHtml: jest.fn((html: string) => /challenge/i.test(html))
}))
import { obscuraReleasePage, scraplingReleasePage } from '../engines'
import { collectReleasePage, validateReleaseCollector } from '../collector'
const url = 'https://www.releases.com/calendar/games'
const parse = jest.fn<Promise<string[]>, [string]>()
const native = jest.fn<Promise<string>, []>()
beforeEach(() => {
  parse.mockImplementation(async (html) => {
    if (html === 'broken') throw new Error('Invalid dates')
    if (html === 'challenge') throw new Error('A fonte exige verificação.')
    return [html]
  })
  native.mockResolvedValue('native')
})

it('preserves the default collector and rejects invalid IPC options', async () => {
  expect(await collectReleasePage(url, {}, parse, native)).toEqual({
    value: ['native']
  })
  expect(scraplingReleasePage).not.toHaveBeenCalled()
  expect(obscuraReleasePage).not.toHaveBeenCalled()
  expect(() => validateReleaseCollector('arbitrary-command')).toThrow(
    'inválido'
  )
})

beforeEach(() => {
  ;(scraplingReleasePage as jest.Mock).mockReset()
  ;(obscuraReleasePage as jest.Mock).mockReset()
})

it.each(['scrapling', 'obscura'] as const)(
  'starts with the integrated browser and leaves %s for later',
  async (collector) => {
    ;(scraplingReleasePage as jest.Mock).mockResolvedValue('preferred')
    ;(obscuraReleasePage as jest.Mock).mockResolvedValue('preferred')
    expect(await collectReleasePage(url, { collector }, parse, native)).toEqual(
      { value: ['native'] }
    )
    expect(scraplingReleasePage).not.toHaveBeenCalled()
    expect(obscuraReleasePage).not.toHaveBeenCalled()
  }
)

it.each(['scrapling', 'obscura'] as const)(
  'uses %s when the integrated browser cannot deliver valid data',
  async (collector) => {
    ;(scraplingReleasePage as jest.Mock).mockResolvedValue('preferred')
    ;(obscuraReleasePage as jest.Mock).mockResolvedValue('preferred')
    expect(
      await collectReleasePage(url, { collector }, parse, async () => 'broken')
    ).toEqual({
      value: ['preferred'],
      warning: expect.stringContaining('Navegador integrado indisponível')
    })
  }
)

it.each([undefined, 'broken', 'challenge'])(
  'keeps the integrated browser failure when the motor has nothing valid (%s)',
  async (html) => {
    ;(scraplingReleasePage as jest.Mock).mockResolvedValue(html)
    await expect(
      collectReleasePage(url, { collector: 'scrapling' }, parse, () =>
        Promise.reject(new Error('A fonte não respondeu a tempo.'))
      )
    ).rejects.toThrow('a tempo')
  }
)

it('preserves the failure when both the preferred and default documents are invalid', async () => {
  ;(scraplingReleasePage as jest.Mock).mockResolvedValue('broken')
  await expect(
    collectReleasePage(
      url,
      { collector: 'scrapling' },
      parse,
      async () => 'broken'
    )
  ).rejects.toThrow('Invalid dates')
})

it('keeps the access check from the integrated browser when the motor is refused too', async () => {
  ;(scraplingReleasePage as jest.Mock).mockRejectedValue(new Error('HTTP 429'))
  await expect(
    collectReleasePage(
      url,
      { collector: 'scrapling' },
      parse,
      async () => 'challenge'
    )
  ).rejects.toThrow('verificação')
})

it.each([{ region: 'uk' as const }, { search: 'Game' }])(
  'uses the existing session for region switching and search (%j)',
  async (query) => {
    expect(
      (
        await collectReleasePage(
          url,
          { ...query, collector: 'scrapling' },
          parse,
          native
        )
      ).value
    ).toEqual(['native'])
    await expect(
      collectReleasePage(
        url,
        { ...query, collector: 'scrapling' },
        parse,
        async () => 'broken'
      )
    ).rejects.toThrow('Invalid dates')
    expect(scraplingReleasePage).not.toHaveBeenCalled()
  }
)
