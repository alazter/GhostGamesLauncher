/**
 * Leitura rápida de cabeçalho, TOC e Build ID (NSO0) de pacotes `.nup` (dumps descriptografados de Switch 2).
 *
 * Layout binário (little-endian, compatível com Longshot / Wondershot `nx2/nup.py`):
 *   0x000  "NUP\x01" header (0x80 bytes), u64 file_size em +0x40
 *   0x080  "TOC\x01" (0x30 bytes): u32 nt, u64 nd, u64 nf, u64 strings_off (a partir de 0x80), u64 strings_size
 *   0x0b0  titles (0x40 bytes cada): u64 title_id, u32 root, u32 exefs, u32 romfs, u32 version
 *   dirs   (24 bytes cada): u32 name_off, u32 name_len, u32 first_child, u32 child_count, u64 0
 *   files  (80 bytes cada): u32 name_off, u32 name_len, u64 size, u64 data_off, u64 stored_size,
 *          [32] sha256, u8 codec (0=raw, 1=zstd), ...
 *   kids   (u32 cada): < nd é diretório, >= nd é arquivo (índice = child - nd)
 *   names  (UTF-8 sem terminador nulo)
 */
import { open, stat } from 'fs/promises'
import type { FileHandle } from 'fs/promises'
import * as zlib from 'zlib'
import type { RecompEntry } from 'common/types/recomp'
import {
  knownRecompText,
  localizeRecompLines,
  recompLanguage
} from './recompText'

const NONE_DIR = 0xffffffff
const MAX_META_BYTES = 128 * 1024 * 1024
const MAX_TITLES = 1024
const NSO_HEADER_NEEDED = 0x60
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const ZSTD_PROBE_BYTES = 512 * 1024

export interface NupTitleInfo {
  index: number
  /** Title ID em 16 dígitos hexadecimais minúsculos (ex.: `040015100b514000`). */
  titleId: string
  version: number
  hasExefs: boolean
  hasRomfs: boolean
  /** Build ID completo (64 hex minúsculos) do `exefs/main` (NSO0), quando legível. */
  mainBuildId?: string
}

export interface NupInspectOk {
  ok: true
  fileSize: number
  declaredSize: number
  titles: NupTitleInfo[]
}

export interface NupInspectError {
  ok: false
  reason: 'not-nup' | 'incomplete' | 'invalid-toc' | 'unreadable'
  message: string
  fileSize?: number
  declaredSize?: number
}

export type NupInspectResult = NupInspectOk | NupInspectError

export type NupValidationResult =
  | { ok: true; info: NupInspectOk }
  | {
      ok: false
      message: string
      shortMessage: string
      /**
       * Só o build do exefs/main difere do `check.nup_build_id` (mesmo jogo). Alguns recomps aceitam
       * mais de uma versão (ex.: Recompia: 3.0.0 e 2.0.1a) mas listam só uma: quem instala apenas
       * avisa e deixa a preparação do próprio recomp conferir.
       */
      buildMismatch?: boolean
    }

const inspectCache = new Map<string, NupInspectResult>()

/**
 * Descomprime apenas os primeiros bytes de um frame Zstd (sem carregar o executável inteiro na RAM)
 * usando o suporte nativo do Node.js (Node 22.15+ / 24+ / Electron 43).
 */
async function decompressZstdHead(
  chunk: Buffer,
  needed: number
): Promise<Buffer | undefined> {
  const zlibAny = zlib as unknown as {
    createZstdDecompress?: () => zlib.ZstdDecompress
    constants?: { ZSTD_e_flush?: number }
  }
  if (typeof zlibAny.createZstdDecompress !== 'function') return undefined
  return new Promise((resolve) => {
    const dec = zlibAny.createZstdDecompress!()
    const parts: Buffer[] = []
    let total = 0
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      const combined = Buffer.concat(parts)
      resolve(
        combined.length >= needed ? combined.subarray(0, needed) : undefined
      )
    }
    dec.on('data', (data: Buffer) => {
      parts.push(data)
      total += data.length
      if (total >= needed) {
        finish()
        dec.destroy()
      }
    })
    dec.on('end', finish)
    dec.on('error', () => finish())
    dec.write(chunk)
    const flushFlag = zlibAny.constants?.ZSTD_e_flush
    if (typeof flushFlag === 'number') dec.flush(flushFlag, finish)
    else dec.end()
  })
}

async function readMainBuildId(
  handle: FileHandle,
  dataOffset: number,
  size: number,
  storedSize: number,
  codec: number,
  physicalSize: number
): Promise<string | undefined> {
  if (size < NSO_HEADER_NEEDED || dataOffset >= physicalSize) return undefined
  const probeLen = Math.min(NSO_HEADER_NEEDED, physicalSize - dataOffset)
  if (probeLen < NSO_HEADER_NEEDED) return undefined
  const head = Buffer.alloc(probeLen)
  const { bytesRead } = await handle.read(head, 0, probeLen, dataOffset)
  if (bytesRead < NSO_HEADER_NEEDED) return undefined

  if (codec === 0 && head.toString('latin1', 0, 4) === 'NSO0') {
    return head.subarray(0x40, 0x60).toString('hex').toLowerCase()
  }

  // Arquivo compactado em Zstd (codec === 1 ou heurística de frame Zstd).
  if (codec === 1 || head.subarray(0, 4).equals(ZSTD_MAGIC)) {
    const avail = Math.min(
      storedSize > 0 ? storedSize : size + 65536,
      physicalSize - dataOffset,
      ZSTD_PROBE_BYTES
    )
    if (avail <= 0) return undefined
    const compressed = Buffer.alloc(avail)
    const readRes = await handle.read(compressed, 0, avail, dataOffset)
    if (readRes.bytesRead <= 0) return undefined
    const plain = await decompressZstdHead(
      compressed.subarray(0, readRes.bytesRead),
      NSO_HEADER_NEEDED
    )
    if (plain && plain.toString('latin1', 0, 4) === 'NSO0') {
      return plain.subarray(0x40, 0x60).toString('hex').toLowerCase()
    }
  }
  return undefined
}

/**
 * Inspeciona cabeçalho, TOC, títulos e Build IDs de um arquivo `.nup`.
 * Executa apenas I/O assíncrono pontual (alguns KB/MB do TOC + cabeçalho do `main`).
 */
export async function inspectNup(
  filePath: string,
  mtimeMs?: number
): Promise<NupInspectResult> {
  let keyMtime = mtimeMs
  if (keyMtime === undefined) {
    const info = await stat(filePath).catch(() => undefined)
    if (!info || !info.isFile()) {
      return {
        ok: false,
        reason: 'unreadable',
        message: 'Não foi possível ler o arquivo .nup selecionado.'
      }
    }
    keyMtime = info.mtimeMs
  }
  const cacheKey = `${filePath}|${keyMtime}`
  const cached = inspectCache.get(cacheKey)
  if (cached) return cached

  let handle: FileHandle | undefined
  try {
    handle = await open(filePath, 'r')
    const { size: physicalSize } = await handle.stat()
    if (physicalSize < 0xb0) {
      const result: NupInspectError = {
        ok: false,
        reason: 'not-nup',
        message: 'Este arquivo é pequeno demais para ser um pacote .nup válido.',
        fileSize: physicalSize
      }
      return result
    }

    const header = Buffer.alloc(0x80)
    await handle.read(header, 0, 0x80, 0)
    if (header.toString('latin1', 0, 4) !== 'NUP\x01') {
      const result: NupInspectError = {
        ok: false,
        reason: 'not-nup',
        message: 'Este arquivo não é um pacote .nup válido.'
      }
      inspectCache.set(cacheKey, result)
      return result
    }

    const declaredSize = Number(header.readBigUInt64LE(0x40))
    if (declaredSize > 0 && physicalSize < declaredSize) {
      const haveMb = Math.round(physicalSize / (1024 * 1024))
      const needMb = Math.round(declaredSize / (1024 * 1024))
      return {
        ok: false,
        reason: 'incomplete',
        message: `O arquivo .nup está incompleto (${haveMb} MB de ${needMb} MB). Baixe ou copie o dump novamente.`,
        fileSize: physicalSize,
        declaredSize
      }
    }

    const toc = Buffer.alloc(0x30)
    await handle.read(toc, 0, 0x30, 0x80)
    if (toc.toString('latin1', 0, 4) !== 'TOC\x01') {
      const result: NupInspectError = {
        ok: false,
        reason: 'invalid-toc',
        message: 'O arquivo .nup está corrompido (TOC inválido).'
      }
      inspectCache.set(cacheKey, result)
      return result
    }

    const nt = toc.readUInt32LE(4)
    const nd = Number(toc.readBigUInt64LE(8))
    const nf = Number(toc.readBigUInt64LE(16))
    const stringsOff = Number(toc.readBigUInt64LE(24))
    const stringsSize = Number(toc.readBigUInt64LE(32))
    const metaSize = 0x80 + stringsOff + stringsSize
    if (
      nt === 0 ||
      nt > MAX_TITLES ||
      metaSize <= 0xb0 ||
      metaSize > MAX_META_BYTES ||
      metaSize > physicalSize
    ) {
      const result: NupInspectError = {
        ok: false,
        reason: 'invalid-toc',
        message: 'O índice interno do arquivo .nup está corrompido ou ilegível.'
      }
      inspectCache.set(cacheKey, result)
      return result
    }

    const meta = Buffer.alloc(metaSize)
    await handle.read(meta, 0, metaSize, 0)
    const dirsAt = 0x80 + 0x30 + 0x40 * nt
    const filesAt = dirsAt + 24 * nd
    const kidsAt = filesAt + 80 * nf
    const stringsAt = 0x80 + stringsOff
    if (kidsAt > stringsAt) {
      const result: NupInspectError = {
        ok: false,
        reason: 'invalid-toc',
        message: 'As tabelas internas do arquivo .nup estão fora dos limites.'
      }
      inspectCache.set(cacheKey, result)
      return result
    }

    const kidsCount = Math.floor((stringsAt - kidsAt) / 4)
    const titles: NupTitleInfo[] = []
    for (let i = 0; i < nt; i++) {
      const o = 0xb0 + 0x40 * i
      const titleId = meta
        .readBigUInt64LE(o)
        .toString(16)
        .padStart(16, '0')
        .toLowerCase()
      const exefs = meta.readUInt32LE(o + 12)
      const romfs = meta.readUInt32LE(o + 16)
      const version = meta.readUInt32LE(o + 20)
      const hasExefs = exefs !== NONE_DIR && exefs < nd
      const hasRomfs = romfs !== NONE_DIR && romfs < nd
      let mainBuildId: string | undefined

      if (hasExefs) {
        const dOff = dirsAt + 24 * exefs
        const first = meta.readUInt32LE(dOff + 8)
        const count = meta.readUInt32LE(dOff + 12)
        for (let c = 0; c < count && first + c < kidsCount; c++) {
          const child = meta.readUInt32LE(kidsAt + 4 * (first + c))
          if (child >= nd && child - nd < nf) {
            const fOff = filesAt + 80 * (child - nd)
            const no = meta.readUInt32LE(fOff)
            const nl = meta.readUInt32LE(fOff + 4)
            if (no + nl <= stringsSize) {
              const name = meta.toString(
                'utf8',
                stringsAt + no,
                stringsAt + no + nl
              )
              if (name === 'main') {
                const fSize = Number(meta.readBigUInt64LE(fOff + 8))
                const dataOff = Number(meta.readBigUInt64LE(fOff + 16))
                const stored = Number(meta.readBigUInt64LE(fOff + 24))
                const codec = meta[fOff + 64]
                mainBuildId = await readMainBuildId(
                  handle,
                  dataOff,
                  fSize,
                  stored,
                  codec,
                  physicalSize
                ).catch(() => undefined)
                break
              }
            }
          }
        }
      }

      titles.push({
        index: i,
        titleId,
        version,
        hasExefs,
        hasRomfs,
        mainBuildId
      })
    }

    const result: NupInspectOk = {
      ok: true,
      fileSize: physicalSize,
      declaredSize,
      titles
    }
    if (inspectCache.size >= 256) {
      const oldest = inspectCache.keys().next().value
      if (oldest) inspectCache.delete(oldest)
    }
    inspectCache.set(cacheKey, result)
    return result
  } catch {
    return {
      ok: false,
      reason: 'unreadable',
      message: 'Não foi possível ler o arquivo .nup selecionado.'
    }
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

/** Retorna os Title IDs (em maiúsculas) dos títulos executáveis de um `.nup` (para o detector de ROMs). */
export async function readNupTitleIds(
  filePath: string,
  mtimeMs?: number
): Promise<string[]> {
  const result = await inspectNup(filePath, mtimeMs)
  if (!result.ok) return []
  const playable = result.titles.filter((t) => t.hasExefs)
  const list = playable.length ? playable : result.titles
  return [...new Set(list.map((t) => t.titleId.toUpperCase()))]
}

const normalizeTitleId = (id: string) =>
  id.toUpperCase().replace(/[^A-Z0-9]/g, '')

const shortBuild = (id: string) => id.slice(0, 8).toLowerCase()

/**
 * Valida se um arquivo `.nup` atende aos requisitos do recomp (título de Switch 2 `0400...`,
 * Title ID esperado e `check.nup_build_id`) antes de disparar o builder externo.
 */
export async function validateNupForRecomp(
  entry: Pick<
    RecompEntry,
    | 'origin'
    | 'romIds'
    | 'romNupBuildIds'
    | 'romSwitchFs'
    | 'romLabel'
    | 'game'
    | 'name'
  >,
  nupPath: string,
  mtimeMs?: number
): Promise<NupValidationResult> {
  const info = await inspectNup(nupPath, mtimeMs)
  if (!info.ok) {
    return { ok: false, message: info.message, shortMessage: info.message }
  }

  const playable = info.titles.filter((t) => t.hasExefs && t.hasRomfs)
  const wantedBuilds = [
    ...new Set(
      [
        ...(entry.romNupBuildIds || []),
        ...(entry.romSwitchFs?.buildIds || [])
      ].map((id) => id.toLowerCase())
    )
  ]
  const buildHint = wantedBuilds.length
    ? `, build ${wantedBuilds.map(shortBuild).join(' ou ')}`
    : ''

  if (!playable.length) {
    const msg =
      'Este .nup não contém um jogo executável (apenas DLC ou add-on sem exefs). Selecione um dump completo do jogo.'
    return { ok: false, message: msg, shortMessage: msg }
  }

  // Recomp de Nintendo Switch 2: títulos nativos de Switch 2 começam com `0400...` (Switch 1 começa com `0100...`).
  if (entry.origin === 'switch2') {
    const sw2Playable = playable.filter((t) => t.titleId.startsWith('0400'))
    const sw1Playable = playable.filter((t) => t.titleId.startsWith('0100'))
    if (!sw2Playable.length && sw1Playable.length) {
      const sw1Ids = [
        ...new Set(sw1Playable.map((t) => t.titleId.toUpperCase()))
      ]
      const hasAddonOnly = info.titles.some((t) => !t.hasExefs && t.hasRomfs)
      const shortMessage = `Este .nup contém apenas a versão de Switch 1 (${sw1Ids.join(', ')}) — falta o título de Nintendo Switch 2 (0400...${buildHint}).`
      const message =
        `Este .nup não contém o jogo de Nintendo Switch 2 (encontrado apenas Switch 1: ${sw1Ids.join(', ')}` +
        `${hasAddonOnly ? ' + add-on sem executável' : ''}). ` +
        `É necessário um dump nativo de Switch 2 (Title ID 0400...${buildHint}).`
      return { ok: false, message, shortMessage }
    }
  }

  // Title IDs explícitos no `recomplauncher.json` (ex.: `040074A01BF12000`).
  if (entry.romIds?.length) {
    const wantedIds = entry.romIds.map(normalizeTitleId).filter(Boolean)
    const foundIds = [...new Set(playable.map((t) => t.titleId.toUpperCase()))]
    const matchesAny = foundIds.some((found) =>
      wantedIds.some(
        (want) => found.startsWith(want) || want.startsWith(found)
      )
    )
    if (!matchesAny) {
      const msg = `Este .nup não corresponde ao jogo esperado (Title ID encontrado: ${foundIds.join(', ')}; esperado: ${wantedIds.join(' ou ')}).`
      return { ok: false, message: msg, shortMessage: msg }
    }
  }

  // Build ID do `exefs/main` exigido por `check.nup_build_id` (ex.: `ec47e6f8`, `e0f3ccfa`, `395fc326`).
  if (wantedBuilds.length) {
    const relevant =
      entry.origin === 'switch2'
        ? playable.filter((t) => t.titleId.startsWith('0400'))
        : playable
    const pool = relevant.length ? relevant : playable
    const foundBuilds = [
      ...new Set(
        pool
          .map((t) => t.mainBuildId)
          .filter((id): id is string => Boolean(id))
      )
    ]
    if (foundBuilds.length) {
      const matchesBuild = foundBuilds.some((found) =>
        wantedBuilds.some((want) => found.startsWith(want))
      )
      if (!matchesBuild) {
        const foundList = foundBuilds.map(shortBuild).join(', ')
        const wantedList = wantedBuilds.map(shortBuild).join(' ou ')
        const msg = `A versão/build deste .nup é incompatível (encontrado: build ${foundList}; esperado: build ${wantedList}). Use um dump na versão exigida pelo recomp.`
        return {
          ok: false,
          message: msg,
          shortMessage: msg,
          buildMismatch: true
        }
      }
    }
  }

  return { ok: true, info }
}

/**
 * Traduz erros comuns de preparação de builders externos (`nup.py`, falta de espaço, .nup inválido)
 * para uma primeira linha clara em PT-BR, preservando o log completo nas linhas abaixo para o relatório.
 */
export function friendlyPrepareError(
  code: number | null,
  lines: string[],
  entry?: Pick<RecompEntry, 'game' | 'name' | 'romNupBuildIds'>
): string {
  const joined = lines.join('\n')
  const buildHint = entry?.romNupBuildIds?.length
    ? ` (build ${entry.romNupBuildIds.map(shortBuild).join(' ou ')})`
    : ''
  let summary: string | undefined

  if (/this \.nup has no .+ title/i.test(joined)) {
    const titleMatch = /this \.nup has no (.+?) title/i.exec(joined)
    const expectedTitle =
      titleMatch?.[1]?.trim() || entry?.game || entry?.name || 'do jogo'
    summary = `Este .nup não contém o título exigido de ${expectedTitle}${buildHint}. Use um dump compatível.`
  } else if (/the \.nup file is incomplete/i.test(joined)) {
    summary =
      'O arquivo .nup está incompleto ou cortado. Baixe ou copie o dump novamente.'
  } else if (/not a NUP package/i.test(joined)) {
    summary = 'O arquivo selecionado não é um pacote .nup válido.'
  } else if (/No space left on device|ENOSPC/i.test(joined)) {
    summary =
      'Espaço insuficiente no disco para concluir a preparação do recomp.'
  } else if (/another program has that part of the file locked/i.test(joined)) {
    summary =
      'Outro programa (antivírus, backup ou sincronização) bloqueou a leitura do arquivo .nup.'
  } else if (/another setup is already using/i.test(joined)) {
    // Trava do próprio setup do recomp (DKB/SPR/TotK-Setup): outra preparação ainda roda nessa pasta.
    summary =
      'Já existe uma preparação deste recomp em andamento. Espere ela terminar (ou cancele) e tente de novo.'
  } else if (/wrong build|build id|unsupported version/i.test(joined)) {
    summary = `A versão/build da ROM não é compatível com este recomp${buildHint}.`
  }

  const language = recompLanguage()
  // Sem resumo próprio: a primeira frase conhecida do recomp, já no idioma do Ghost.
  const known =
    language === 'pt'
      ? lines.map((line) => knownRecompText(line)).find(Boolean)
      : undefined
  const header =
    summary ||
    known ||
    `A preparação parou com o código ${code ?? 'desconhecido'}.`
  const details = localizeRecompLines(lines, language).filter(
    (line) => line !== header
  )
  return details.length ? `${header}\n${details.join('\n')}` : header
}
