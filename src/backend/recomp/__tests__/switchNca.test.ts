import { createCipheriv, createHash, randomBytes } from 'crypto'
import {
  lz4Block,
  NcaError,
  openNca,
  openSection,
  parseProdKeys,
  pfs0Files,
  xtsEncryptForTest,
  type Storage
} from '../switchNca'

const memory = (data: Buffer): Storage => ({
  size: data.length,
  read: async (offset, length) =>
    data.subarray(offset, Math.min(data.length, offset + length))
})

function ecbEncrypt(key: Buffer, data: Buffer) {
  const cipher = createCipheriv('aes-128-ecb', key, null)
  cipher.setAutoPadding(false)
  return Buffer.concat([cipher.update(data), cipher.final()])
}

function pfs0(files: Record<string, Buffer>) {
  const names = Object.keys(files)
  let strings = Buffer.concat(names.map((name) => Buffer.from(`${name}\0`)))
  strings = Buffer.concat([
    strings,
    Buffer.alloc((4 - (strings.length % 4)) % 4)
  ])
  const head = Buffer.alloc(0x10 + names.length * 0x18)
  head.write('PFS0', 0, 'latin1')
  head.writeUInt32LE(names.length, 4)
  head.writeUInt32LE(strings.length, 8)
  let offset = 0
  let nameOffset = 0
  names.forEach((name, index) => {
    const at = 0x10 + index * 0x18
    head.writeBigUInt64LE(BigInt(offset), at)
    head.writeBigUInt64LE(BigInt(files[name].length), at + 8)
    head.writeUInt32LE(nameOffset, at + 16)
    offset += files[name].length
    nameOffset += Buffer.byteLength(name) + 1
  })
  return Buffer.concat([head, strings, ...names.map((name) => files[name])])
}

/** NCA sintético com uma seção PFS0 (AES-CTR, hash SHA-256 em 2 camadas), cifrado como o console faz. */
function syntheticNca(files: Record<string, Buffer>) {
  const headerKey = randomBytes(32)
  const keyAreaKey = randomBytes(16)
  const ctrKey = randomBytes(16)
  const blockSize = 0x200
  const data = pfs0(files)
  const blocks = Math.ceil(data.length / blockSize)
  const hashes = Buffer.concat(
    Array.from({ length: blocks }, (_, block) => {
      const piece = Buffer.alloc(blockSize)
      data.copy(piece, 0, block * blockSize, (block + 1) * blockSize)
      return createHash('sha256').update(piece).digest()
    })
  )
  const dataOffset = Math.ceil(hashes.length / 0x200) * 0x200
  const plain = Buffer.alloc(
    Math.ceil((dataOffset + data.length) / 0x200) * 0x200
  )
  hashes.copy(plain, 0)
  data.copy(plain, dataOffset)

  const header = Buffer.alloc(0xc00)
  header.write('NCA3', 0x200, 'latin1')
  header[0x205] = 0
  header.writeBigUInt64LE(BigInt('0x01007ef00011e000'), 0x210)
  header.writeUInt32LE(6, 0x240)
  header.writeUInt32LE(6 + plain.length / 0x200, 0x244)
  ecbEncrypt(keyAreaKey, ctrKey).copy(header, 0x320)
  const fs = header.subarray(0x400, 0x600)
  fs[2] = 1
  fs[3] = 2
  fs[4] = 3
  fs.writeInt32LE(blockSize, 0x28)
  fs.writeInt32LE(2, 0x2c)
  fs.writeBigInt64LE(BigInt(0), 0x30)
  fs.writeBigInt64LE(BigInt(hashes.length), 0x38)
  fs.writeBigInt64LE(BigInt(dataOffset), 0x40)
  fs.writeBigInt64LE(BigInt(data.length), 0x48)
  fs.writeUInt32LE(0, 0x140)
  fs.writeUInt32LE(0x1234, 0x144)

  const iv = Buffer.alloc(16)
  iv.writeUInt32BE(0x1234, 0)
  iv.writeBigUInt64BE(BigInt(0xc00 / 16), 8)
  const cipher = createCipheriv('aes-128-ctr', ctrKey, iv)
  const body = Buffer.concat([cipher.update(plain), cipher.final()])
  const nca = Buffer.concat([xtsEncryptForTest(headerKey, header, 0), body])
  const keys = parseProdKeys(
    `header_key = ${headerKey.toString('hex')}\nkey_area_key_application_00 = ${keyAreaKey.toString('hex')}\nodd_key = abc\n`
  )
  return { nca, keys, dataOffset }
}

describe('leitor nativo de NCA', () => {
  const files = {
    main: Buffer.concat([Buffer.from('NSO0'), randomBytes(3000)]),
    'main.npdm': randomBytes(777)
  }

  test('abre o cabeçalho, decifra a seção e confere os hashes', async () => {
    const { nca, keys } = syntheticNca(files)
    const opened = await openNca(memory(nca), keys, new Map(), 'teste.nca')
    expect(opened.titleId).toBe('01007ef00011e000')
    expect(opened.sections).toHaveLength(1)
    const storage = await openSection(opened, opened.sections[0], undefined, {
      verify: true
    })
    const list = await pfs0Files(storage)
    expect(list.map((file) => file.path)).toEqual(['main', 'main.npdm'])
    for (const file of list)
      expect(
        (await storage.read(file.offset, file.size)).equals(
          files[file.path as keyof typeof files]
        )
      ).toBe(true)
  })

  test('recusa conteúdo alterado', async () => {
    const { nca, keys, dataOffset } = syntheticNca(files)
    nca[0xc00 + dataOffset + 100] ^= 1
    const opened = await openNca(memory(nca), keys, new Map(), 'teste.nca')
    const storage = await openSection(opened, opened.sections[0], undefined, {
      verify: true
    })
    await expect(pfs0Files(storage)).rejects.toThrow(/não confere/)
  })

  test('explica quando a header_key não abre o pacote', async () => {
    const { nca } = syntheticNca(files)
    const other = parseProdKeys(
      `header_key = ${randomBytes(32).toString('hex')}`
    )
    await expect(
      openNca(memory(nca), other, new Map(), 'teste.nca')
    ).rejects.toThrow(/prod\.keys não abre/)
  })

  test('pede a title key quando o pacote não traz o ticket', async () => {
    const { nca, keys } = syntheticNca(files)
    // Rights ID não nulo no cabeçalho: refaz o cabeçalho cifrado com ele.
    const headerKey = keys.header
    const { createDecipheriv } = await import('crypto')
    const header = Buffer.alloc(0xc00)
    for (let at = 0; at < 0xc00; at += 0x200) {
      const tweak = Buffer.alloc(16)
      tweak.writeBigUInt64BE(BigInt(at / 0x200), 8)
      const decipher = createDecipheriv('aes-128-xts', headerKey, tweak)
      Buffer.concat([
        decipher.update(nca.subarray(at, at + 0x200)),
        decipher.final()
      ]).copy(header, at)
    }
    header.fill(0xaa, 0x230, 0x240)
    xtsEncryptForTest(headerKey, header, 0).copy(nca, 0)
    await expect(
      openNca(memory(nca), keys, new Map(), 'teste.nca')
    ).rejects.toThrow(/title key/)
  })

  test('prod.keys sem header_key', () => {
    expect(() => parseProdKeys('titlekek_00 = 00')).toThrow(NcaError)
  })
})

describe('AES-XTS próprio', () => {
  test('igual ao XTS do OpenSSL com o tweak do Switch', () => {
    const key = randomBytes(32)
    const data = randomBytes(0x600)
    const ours = xtsEncryptForTest(key, data, 7)
    for (let sector = 0; sector < 3; sector++) {
      const tweak = Buffer.alloc(16)
      tweak.writeBigUInt64BE(BigInt(7 + sector), 8)
      const cipher = createCipheriv('aes-128-xts', key, tweak)
      const expected = Buffer.concat([
        cipher.update(data.subarray(sector * 0x200, (sector + 1) * 0x200)),
        cipher.final()
      ])
      expect(
        ours.subarray(sector * 0x200, (sector + 1) * 0x200).equals(expected)
      ).toBe(true)
    }
  })
})

describe('LZ4', () => {
  test('literais e repetição sobreposta', () => {
    // "abc" literal + match distância 3, tamanho 9 => "abcabcabcabc"
    const block = Buffer.from([0x35, 0x61, 0x62, 0x63, 0x03, 0x00])
    expect(lz4Block(block, 12).toString()).toBe('abcabcabcabc')
  })

  test('literais longos (extensão do tamanho)', () => {
    const text = Buffer.alloc(20, 0x41)
    const block = Buffer.concat([Buffer.from([0xf0, 5]), text])
    expect(lz4Block(block, 20).equals(text)).toBe(true)
  })

  test('recusa bloco corrompido', () => {
    expect(() => lz4Block(Buffer.from([0x10, 0x61, 0x09, 0x00]), 10)).toThrow(
      NcaError
    )
  })
})
