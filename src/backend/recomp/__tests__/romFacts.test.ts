import {
  buildCompatibleRomInfo,
  romFactsFromText
} from 'frontend/screens/ExternalGames/Recomp/romCompatibility'

describe('ROM compatível: fatos tirados do texto do projeto', () => {
  it('Gran Turismo 7 (RyGT7): serial CUSA24769', () => {
    const facts = romFactsFromText(
      "Your decrypted PS4 CUSA24769 base game folder (with eboot.bin), your PS4's system modules and fonts folder, and optionally an update; Windows x64 with a Vulkan GPU."
    )
    expect(facts.serials).toEqual(['CUSA24769'])
  })

  it('Origami King: versão 1.0.1 e Build ID', () => {
    const facts = romFactsFromText(
      'Your own legally dumped Paper Mario: The Origami King v1.0.1 (Build ID E74395F066FD8CCB), unpacked into exefs/ and romfs/ folders.'
    )
    expect(facts.versions).toEqual(['1.0.1'])
    expect(facts.buildIds).toEqual(['E74395F066FD8CCB'])
  })

  it('Midnight Club 3: regiões USA e Europa', () => {
    const facts = romFactsFromText(
      'Your own Midnight Club 3: DUB Edition Remix disc image (.iso or .cci), European (PAL) or USA Xbox release.'
    )
    expect(facts.regions).toEqual(['USA', 'Europa (PAL)'])
  })

  it('Battlefield 1943: versão 1.06 do pacote', () => {
    expect(
      romFactsFromText(
        'Xbox 360 copy of Battlefield 1943 (package, version 1.06) and/or Battlefield: Bad Company (USA disc .iso), or an unpacked folder with default.xex.'
      ).versions
    ).toEqual(['1.06'])
  })

  it('o card mostra os fatos mesmo quando a frase não tem tradução', () => {
    const info = buildCompatibleRomInfo(
      {
        game: 'Gran Turismo 7',
        needs:
          "Your decrypted PS4 CUSA24769 base game folder (with eboot.bin), your PS4's system modules and fonts folder, and optionally an update; Windows x64 with a Vulkan GPU.",
        romExtensions: ['pkg'],
        romAcceptsFolder: true,
        originName: 'PlayStation 4'
      },
      'pt-BR'
    )
    expect(info.details).toContain('ID esperado: CUSA24769')
  })

  it('README: avisa onde ficam as versões exatas', () => {
    const info = buildCompatibleRomInfo(
      {
        game: 'Gran Turismo 7',
        needs:
          'Your own PS4 copy of Gran Turismo Sport or Gran Turismo 7 (exact versions in the README)',
        romExtensions: ['pkg'],
        romAcceptsFolder: false,
        originName: 'PlayStation 4'
      },
      'pt-BR'
    )
    expect(info.details).toContain(
      'Versões exatas: veja o README do projeto (GitHub)'
    )
  })
})
