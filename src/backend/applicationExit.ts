interface ExitOptions {
  confirm: () => Promise<boolean>
  hide: () => void
  presence: (signal: AbortSignal) => Promise<unknown>
  backup: (signal: AbortSignal) => Promise<unknown>
  exit: () => void
  report: (task: string, error: unknown) => void
  presenceTimeout?: number
  backupTimeout?: number
  /** Tempo para a tarefa abortada gravar o próprio estado antes do app.exit(). */
  abortGrace?: number
}

/** A tarefa não terminou no prazo de encerramento e foi interrompida. */
export class ExitDeadlineError extends Error {
  constructor() {
    super('Tempo limite de encerramento atingido.')
    this.name = 'ExitDeadlineError'
  }
}

async function boundedExitTask(
  run: (signal: AbortSignal) => Promise<unknown>,
  timeout: number,
  abortGrace: number
) {
  const controller = new AbortController()
  const task = Promise.resolve().then(() => run(controller.signal))
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const finished = await Promise.race([
      task.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), timeout)
      })
    ])
    if (finished) return
    controller.abort()
    if (abortGrace <= 0) throw new ExitDeadlineError()
    // Dá à tarefa um instante para tratar o abort (ex.: marcar o backup como
    // pendente) antes de o processo terminar; sem isso a gravação se perdia.
    await Promise.race([
      task.catch(() => undefined),
      new Promise<void>((resolve) => {
        clearTimeout(timer)
        timer = setTimeout(resolve, abortGrace)
      })
    ])
    throw new ExitDeadlineError()
  } finally {
    clearTimeout(timer)
  }
}

/** One confirmation/backup per exit, with independent network deadlines. */
export function createExitHandler(options: ExitOptions): () => Promise<void> {
  let pending: Promise<void> | undefined
  const grace = options.abortGrace ?? 1000
  return () => {
    if (!pending) {
      pending = (async () => {
        if (!(await options.confirm())) return
        options.hide()
        try {
          await Promise.all([
            boundedExitTask(
              options.presence,
              options.presenceTimeout ?? 1500,
              0
            ).catch((error) => options.report('GOG presence', error)),
            boundedExitTask(
              options.backup,
              options.backupTimeout ?? 15000,
              grace
            ).catch((error) => options.report('Cloud backup', error))
          ])
        } finally {
          options.exit()
        }
      })().finally(() => {
        pending = undefined
      })
    }
    return pending
  }
}
