import { performance } from 'perf_hooks'

/**
 * Marcas de tempo da inicialização, em milissegundos desde o início do
 * processo (performance.timeOrigin). Servem para enxergar no log qual etapa
 * atrasa a abertura do Ghost; não mudam o comportamento do app.
 */
const marks: Array<{ label: string; at: number }> = []
let reported = false

export function markStartup(label: string): void {
  if (reported) return
  marks.push({ label, at: Math.round(performance.now()) })
}

/** Resumo de uma linha: "ready 812ms | migrations 840ms (+28) | ...". */
export function startupSummary(): string {
  let previous = 0
  return marks
    .map(({ label, at }) => {
      const delta = at - previous
      previous = at
      return `${label} ${at}ms (+${delta})`
    })
    .join(' | ')
}

/** Fecha a medição (chamada uma vez, quando o frontend avisa que está pronto). */
export function finishStartup(label = 'frontendReady'): string {
  markStartup(label)
  reported = true
  return startupSummary()
}
