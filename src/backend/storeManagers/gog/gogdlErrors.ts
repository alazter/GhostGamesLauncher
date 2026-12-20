import type { ExecResult } from 'common/types'

export interface GogdlTransferFailureContext {
  title: string
  installPath: string
  operation: 'install' | 'update'
  expectedDiskSize?: number
  actualDiskSize?: number
  installPathExists?: boolean
}

/**
 * Detecta falhas silenciosas do `gogdl` no Windows (onde `powershell Start-Process -Wait`
 * não propaga o código de saída non-zero) para evitar que um download abortado seja
 * registrado como instalação concluída com 0 bytes.
 */
export function detectGogdlTransferFailure(
  res: Pick<ExecResult, 'stdout' | 'stderr' | 'error' | 'abort'>,
  context: GogdlTransferFailureContext
): string | null {
  if (res.abort) return null

  const opVerb = context.operation === 'update' ? 'atualizar' : 'instalar'
  const combined = `${res.stdout || ''}\n${res.stderr || ''}`

  if (/Unable to proceed,\s*Not enough disk space|Not enough disk space/i.test(combined)) {
    return `Espaço em disco insuficiente em "${context.installPath}" para ${opVerb} ${context.title}. Libere espaço nessa unidade ou escolha outro disco com espaço disponível.`
  }

  if (
    /Authorization failed|Invalid credentials|Token expired|401 Unauthorized/i.test(
      combined
    )
  ) {
    return `Falha de autenticação na conta GOG ao ${opVerb} ${context.title}. Faça login novamente na GOG e tente outra vez.`
  }

  const fatalMatch = combined.match(
    /(Unable to proceed[^\r\n]*|\[[^\]]+\]\s+CRITICAL:[^\r\n]*|Traceback \(most recent call last\):[^\r\n]*)/i
  )
  if (fatalMatch) {
    return `O GOGDL interrompeu o download ao ${opVerb} ${context.title}: ${fatalMatch[1].trim()}`
  }

  if (context.operation === 'install') {
    const missingFolder = context.installPathExists === false
    const emptyExpectedInstall =
      typeof context.actualDiskSize === 'number' &&
      context.actualDiskSize === 0 &&
      (context.expectedDiskSize ?? 0) > 0

    if (missingFolder || emptyExpectedInstall) {
      return `Nenhum arquivo de ${context.title} foi gravado em "${context.installPath}". Verifique o espaço livre no disco de destino e o log de instalação.`
    }
  }

  return null
}
