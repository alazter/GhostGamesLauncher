import { createHash } from 'crypto'
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'graceful-fs'
import { join } from 'path'

type Snapshot = Record<string, string>

interface BackupIndex {
  version: 1
  /** Valores pequenos, guardados no próprio índice. */
  values: Snapshot
  /** Valores grandes: chave -> hash do arquivo que guarda o conteúdo. */
  files: Record<string, string>
}

export interface WriteResult {
  /** Bytes gravados no disco; 0 quando nada mudou. */
  bytesWritten: number
}

const INDEX_NAME = 'index.json'
const INLINE_LIMIT = 16 * 1024
const BLOB_FILE = /^[0-9a-f]{64}\.json(\.tmp)?$/

const sha256 = (content: string) =>
  createHash('sha256').update(content, 'utf8').digest('hex')

/**
 * Cópia das preferências da interface (localStorage), usada nos backups.
 *
 * Ela tem vários MB (logos das lojas, imagem de fundo) e morava dentro das
 * configurações, então mudar qualquer ajuste regravava tudo em dois arquivos.
 * Aqui cada valor grande fica num arquivo próprio, com o hash do conteúdo no
 * nome: só o que mudou é gravado. O índice é trocado por último e de uma vez;
 * se o Ghost fechar no meio, continua valendo a cópia anterior inteira.
 */
export class PreferencesBackupStore {
  /**
   * Valores grandes já gravados ou conferidos nesta sessão. Comparar com eles
   * evita recalcular o hash de vários MB a cada salvamento.
   */
  private readonly saved = new Map<string, { value: string; hash: string }>()

  constructor(
    private readonly folder: string,
    private readonly onError: (message: string) => void = () => undefined
  ) {}

  /** A cópia guardada, ou undefined se ainda não existe nenhuma. */
  public read(): Snapshot | undefined {
    const index = this.readIndex()
    if (!index) return undefined
    const snapshot: Snapshot = { ...index.values }
    for (const [key, hash] of Object.entries(index.files)) {
      const content = this.readBlob(hash)
      if (content === undefined) {
        this.onError(`Preferences backup: content of "${key}" is unreadable`)
        continue
      }
      snapshot[key] = JSON.parse(content) as string
    }
    return snapshot
  }

  public write(snapshot: Snapshot): WriteResult {
    mkdirSync(this.folder, { recursive: true })
    const index: BackupIndex = { version: 1, values: {}, files: {} }
    let bytesWritten = 0

    for (const [key, value] of Object.entries(snapshot)) {
      if (value.length <= INLINE_LIMIT) {
        index.values[key] = value
        continue
      }
      const known = this.saved.get(key)
      if (known?.value === value && existsSync(this.blobPath(known.hash))) {
        index.files[key] = known.hash
        continue
      }
      const content = JSON.stringify(value)
      const hash = sha256(content)
      index.files[key] = hash
      if (this.readBlob(hash) === undefined) {
        bytesWritten += this.replaceFile(this.blobPath(hash), content)
      }
      this.saved.set(key, { value, hash })
    }

    for (const key of this.saved.keys()) {
      if (!(key in index.files)) this.saved.delete(key)
    }

    const serialized = JSON.stringify(index)
    if (serialized !== this.readText(join(this.folder, INDEX_NAME))) {
      bytesWritten += this.replaceFile(
        join(this.folder, INDEX_NAME),
        serialized
      )
      this.removeUnused(new Set(Object.values(index.files)))
    }
    return { bytesWritten }
  }

  private blobPath(hash: string) {
    return join(this.folder, `${hash}.json`)
  }

  private readText(file: string): string | undefined {
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return undefined
    }
  }

  /** Só devolve o conteúdo se ele estiver íntegro. */
  private readBlob(hash: string): string | undefined {
    const content = this.readText(this.blobPath(hash))
    return content !== undefined && sha256(content) === hash
      ? content
      : undefined
  }

  private readIndex(): BackupIndex | undefined {
    const text = this.readText(join(this.folder, INDEX_NAME))
    if (!text) return undefined
    try {
      const index = JSON.parse(text) as BackupIndex
      if (index?.version === 1 && index.values && index.files) return index
    } catch {}
    this.onError('Preferences backup: index is unreadable')
    return undefined
  }

  private replaceFile(target: string, content: string): number {
    const temporary = `${target}.tmp`
    const fd = openSync(temporary, 'w')
    try {
      writeFileSync(fd, content, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temporary, target)
    return Buffer.byteLength(content)
  }

  private removeUnused(used: Set<string>) {
    try {
      for (const name of readdirSync(this.folder)) {
        if (!BLOB_FILE.test(name)) continue
        const hash = name.slice(0, 64)
        if (used.has(hash) && !name.endsWith('.tmp')) continue
        rmSync(join(this.folder, name), { force: true })
      }
    } catch {
      // Sobras não atrapalham: a próxima gravação tenta apagar de novo.
    }
  }
}
