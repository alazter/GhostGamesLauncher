import {
  isSwitchFilesError,
  knownRecompText,
  localizeRecompLines,
  localizeRecompStep,
  looksEnglish,
  recompLanguage
} from '../recompText'
import { friendlyPrepareError } from '../nup'
import { normalizeCatalog } from '../catalog'

jest.mock('i18next', () => ({ language: 'pt_BR' }))

describe('textos do recomp no idioma do Ghost', () => {
  it('segue o idioma escolhido', () => {
    expect(recompLanguage('pt_BR')).toBe('pt')
    expect(recompLanguage('pt')).toBe('pt')
    expect(recompLanguage('en')).toBe('en')
    expect(recompLanguage()).toBe('pt')
  })

  it('traduz as etapas conhecidas (rótulo e linhas progress)', () => {
    expect(
      localizeRecompStep(
        'Game files, fonts and the game code, from your own copy',
        undefined,
        'pt'
      )
    ).toBe('Arquivos do jogo, fontes e código do jogo, a partir da sua cópia')
    expect(
      localizeRecompStep('Compiling game code: 90/554 files', undefined, 'pt')
    ).toBe('Compilando o código do jogo: 90 de 554 arquivos')
    expect(
      localizeRecompStep(
        'Generating game code: 141/553 chunks',
        undefined,
        'pt'
      )
    ).toBe('Gerando o código do jogo: 141 de 553 blocos')
    expect(
      localizeRecompStep('Getting the compiler (once)', undefined, 'pt')
    ).toBe('Baixando o compilador (só na primeira vez)')
  })

  it('troca inglês desconhecido por uma frase em português e mantém o que já é português', () => {
    expect(
      localizeRecompStep(
        'Warming up the flux capacitor for your game',
        'Preparando…',
        'pt'
      )
    ).toBe('Preparando…')
    expect(
      localizeRecompStep('Procurando a atualização do jogo…', 'x', 'pt')
    ).toBe('Procurando a atualização do jogo…')
  })

  it('em inglês, deixa o texto do recomp como veio', () => {
    expect(
      localizeRecompStep('Checking your copy of the game', 'x', 'en')
    ).toBe('Checking your copy of the game')
  })

  it('reconhece inglês sem confundir com português', () => {
    expect(looksEnglish('The setup needs the game and the firmware')).toBe(true)
    expect(looksEnglish('A preparação parou com o código 2.')).toBe(false)
  })

  it('erro do recomp: resumo em português e saída original identificada', () => {
    const lines = [
      'The setup needs the game, prod.keys and the Switch firmware. Start smm2-dx once and choose the firmware on its setup screen, or turn Easy Setup off for it in RecompLauncher.'
    ]
    expect(knownRecompText(lines[0])).toContain('firmware do Switch')
    const localized = localizeRecompLines(lines, 'pt')
    expect(localized).toContain('Saída original do recomp (em inglês):')
    expect(localized).toContain(lines[0])
    const message = friendlyPrepareError(2, lines)
    expect(message.split('\n')[0]).toContain('firmware do Switch')
    expect(message).toContain(lines[0])
  })

  it('erro de certificado e --game vazio viram frases em português', () => {
    expect(
      friendlyPrepareError(1, [
        '<urlopen error [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: certificate has expired (_ssl.c:1082)>'
      ]).split('\n')[0]
    ).toContain('certificado vencido')
    expect(
      friendlyPrepareError(2, ['Use --prepare --game=<folder or .nup>.']).split(
        '\n'
      )[0]
    ).toBe('O recomp não recebeu o arquivo do jogo para preparar.')
  })
})

describe('firmware do Switch opcional citado nos argumentos (SMM2 DX)', () => {
  it('o Ghost procura o firmware e marca como opcional', () => {
    const { entries } = normalizeCatalog({
      apps: [
        {
          id: 'smm2-dx',
          name: 'SMM2 DX',
          origin: 'switch',
          repo: 'dev/smm2',
          tag: 'v0.7.17',
          version: '0.7.17',
          systems: ['windows'],
          assets: { windows: 'smm2-*-windows-x64.zip' },
          launcher: {
            inputs: [
              {
                id: 'game',
                role: 'game',
                label:
                  'Your own Super Mario Maker 2 version 3.0.3: the NSP or XCI',
                formats: [{ type: 'file', extensions: ['nsp', 'xci'] }],
                check: { ids: ['01009B90006DC000'] }
              },
              {
                id: 'keys',
                role: 'key',
                label: 'Your Switch prod.keys',
                formats: [{ type: 'file', extensions: ['keys'] }]
              },
              {
                id: 'firmware',
                role: 'other',
                optional: true,
                label:
                  "Your Switch firmware folder, if setup can't find one from an emulator.",
                formats: [{ type: 'folder' }]
              }
            ],
            start: { program: ['smm2.exe'] },
            prepare: {
              program: ['smm2.exe'],
              args: [
                '--prepare',
                '--game={input:game}',
                '--keys={input:keys}',
                '--firmware={input:firmware}'
              ]
            }
          }
        }
      ]
    })
    const firmware = entries[0].autoInputs?.find(
      (input) => input.id === 'firmware'
    )
    expect(firmware).toMatchObject({ kind: 'switch-firmware', optional: true })
  })
})

describe('nova tentativa ao escolher chaves/firmware', () => {
  it('reconhece as falhas por chaves ou firmware do Switch', () => {
    expect(
      isSwitchFilesError(
        'The setup needs the game, prod.keys and the Switch firmware.'
      )
    ).toBe(true)
    expect(
      isSwitchFilesError(
        'Este recomp pede o prod.keys do seu console e o Ghost não achou.'
      )
    ).toBe(true)
    expect(isSwitchFilesError('Sem espaço em disco.')).toBe(false)
    expect(isSwitchFilesError(undefined)).toBe(false)
  })
})

it('traduz Recompiling...', () => {
  expect(localizeRecompStep('Recompiling...')).toBe('Recompilando o jogo…')
})
