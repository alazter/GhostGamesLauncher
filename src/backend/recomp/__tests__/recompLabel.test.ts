import { translateRecompLabel } from 'common/recompLabel'

describe('descrição da entrada do recomp em português', () => {
  it('Cadence of Hyrule: pasta, jogo base, atualização e prod.keys', () => {
    expect(
      translateRecompLabel(
        "A folder with your own dump of Cadence of Hyrule for Nintendo Switch: the base game 1.0.0 (NSP, XCI, NSZ or XCZ), the 1.5.0 update (NSP or NSZ) and your console's prod.keys."
      )
    ).toBe(
      'Uma pasta com o seu dump de Cadence of Hyrule do Nintendo Switch: jogo base 1.0.0 (NSP, XCI, NSZ ou XCZ), atualização 1.5.0 (NSP ou NSZ) e o prod.keys do seu console.'
    )
  })

  it('"Your own copy of X" (needs do catálogo)', () => {
    expect(
      translateRecompLabel(
        "Your own copy of The Legend of Zelda: Majora's Mask"
      )
    ).toBe("A sua própria cópia de The Legend of Zelda: Majora's Mask.")
  })

  it('frase que não reconhece inteira: não inventa tradução', () => {
    expect(
      translateRecompLabel(
        "Your Mario Tennis Fever (Switch 2) with Update 1.1.1 (v327680): the .nup with the base game and the update, or a folder with the 1.1.1 update's exefs and romfs."
      )
    ).toBeUndefined()
    expect(translateRecompLabel('')).toBeUndefined()
  })
})
