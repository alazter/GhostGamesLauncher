import { type RefObject, useEffect } from 'react'

/** Textos de uma linha que os cards da busca cortam com "…" (nome, grupo, versão, metadados). */
export const CUT_TEXT_SELECTOR = [
  '.modernStoreCardTitle',
  '.modernStoreCardCracker',
  '.otherGameMiniTitle',
  '.otherGameMiniSub',
  '.catalogCardTitle',
  '.suggestionTitle',
  '.ghostReplacementGameCard .gameTitle',
  '.richMetaValue'
].join(', ')

/** Seletor global (App): todo texto de uma linha cortado com "…" por estilo inline. */
export const INLINE_CUT_TEXT_SELECTOR = '[style*="text-overflow: ellipsis"]'

/** Velocidade média de leitura (px/s); o trajeto começa e termina mais devagar. */
export const AUTO_SCROLL_SPEED = 12
const PAUSE_START = 2200 // ms parado no começo, para ler o início
const PAUSE_END = 1600 // ms parado no fim, para ler o final
const MIN_TRAVEL = 1500 // ms: texto quase cabendo não dá "tranco"
const RESCAN = 1000 // ms entre buscas por textos cortados novos
const MAX_STEP = 100 // ms: quadro atrasado (CPU ocupada) não vira salto

/** Duração de cada trecho do ciclo (parado → vai → parado → volta) para `max` px escondidos. */
export function autoScrollTiming(max: number) {
  const travel = Math.max(MIN_TRAVEL, (max / AUTO_SCROLL_SPEED) * 1000)
  return { travel, cycle: PAUSE_START + travel + PAUSE_END + travel }
}

/**
 * Posição (px) no ciclo pelo tempo decorrido. É calculada, não somada quadro a quadro: não acelera com
 * quadros irregulares nem com várias chamadas no mesmo quadro.
 */
export function autoScrollPosition(max: number, elapsed: number) {
  const { travel, cycle } = autoScrollTiming(max)
  const ease = (x: number) => x * x * (3 - 2 * x) // suave na saída e na chegada
  let t = ((elapsed % cycle) + cycle) % cycle
  if (t < PAUSE_START) return 0
  t -= PAUSE_START
  if (t < travel) return max * ease(t / travel)
  t -= travel
  if (t < PAUSE_END) return max
  t -= PAUSE_END
  return max * (1 - ease(t / travel))
}

type Motion = {
  /** Início (ms) do ciclo; o hover o empurra junto com o tempo, congelando a posição. */
  start: number
  max: number
  /** Último scrollLeft escrito (não reescreve o mesmo valor a cada quadro). */
  written: number
  /** text-overflow inline original, devolvido quando o texto para de rolar. */
  originalOverflow: string
}
type Source = { root: RefObject<HTMLElement | null>; selector: string }
type Engine = {
  add: (source: Source) => void
  remove: (source: Source) => void
  stop: () => void
}

/*
 * Um laço só para o app inteiro (App + páginas) e um registro só por elemento. Antes cada uso do hook tinha
 * o seu laço; com duas cópias do módulo (recarga no dev) dois laços escreviam no mesmo texto e ele corria.
 */
const GLOBAL_KEY = '__ghostAutoScrollEngine'
type GlobalWithEngine = typeof globalThis & { [GLOBAL_KEY]?: Engine }

function createEngine(): Engine {
  const sources = new Set<Source>()
  const motions = new Map<HTMLElement, Motion>()
  let frame = 0
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let resizeTimer: ReturnType<typeof setTimeout> | undefined
  let last = 0
  let lastScan = 0
  let listening = false

  const release = (element: HTMLElement, motion: Motion) => {
    element.scrollLeft = 0
    element.style.textOverflow = motion.originalOverflow
    motions.delete(element)
  }

  const scan = (now: number) => {
    lastScan = now
    // Passo 1: só LEITURAS de layout (nada de escrita no meio -> sem layout thrashing).
    const measured = new Map<HTMLElement, number>()
    const measure = (element: HTMLElement) => {
      if (measured.has(element) || !element.isConnected) return
      const overflow = element.scrollWidth - element.clientWidth
      if (overflow > 2) measured.set(element, Math.ceil(overflow))
    }
    for (const { root, selector } of sources)
      root.current?.querySelectorAll<HTMLElement>(selector).forEach(measure)
    // Já em movimento: o "…" virou "clip", então o seletor de estilo inline não o acha mais.
    for (const element of motions.keys()) measure(element)

    // Passo 2: só ESCRITAS.
    for (const [element, motion] of [...motions])
      if (!measured.has(element)) release(element, motion)
    for (const [element, max] of measured) {
      const existing = motions.get(element)
      if (existing) {
        existing.max = max
        continue
      }
      motions.set(element, {
        start: now,
        max,
        written: -1,
        originalOverflow: element.style.textOverflow
      })
      // Enquanto rola, o "…" sairia no meio do texto.
      element.style.textOverflow = 'clip'
    }
  }

  const schedule = () => {
    if (frame || idleTimer || document.hidden || sources.size === 0) return
    if (motions.size > 0) {
      frame = requestAnimationFrame(tick)
      return
    }
    idleTimer = setTimeout(() => {
      idleTimer = undefined
      if (document.hidden || sources.size === 0) return
      scan(performance.now())
      last = 0
      schedule()
    }, RESCAN)
  }

  const tick = (now: number) => {
    frame = 0
    if (document.hidden) return
    const step = last ? Math.min(MAX_STEP, Math.max(0, now - last)) : 0
    last = now
    if (now - lastScan > RESCAN) scan(now)
    for (const [element, motion] of motions) {
      if (!element.isConnected) {
        motions.delete(element)
        continue
      }
      if (element.matches(':hover')) {
        motion.start += step
        continue
      }
      const position =
        Math.round(autoScrollPosition(motion.max, now - motion.start) * 2) / 2
      if (position !== motion.written) {
        motion.written = position
        element.scrollLeft = position
      }
    }
    schedule()
  }

  const cancel = () => {
    if (frame) cancelAnimationFrame(frame)
    if (idleTimer) clearTimeout(idleTimer)
    frame = 0
    idleTimer = undefined
    last = 0
  }

  const refresh = () => {
    cancel()
    if (document.hidden || sources.size === 0) return
    scan(performance.now())
    schedule()
  }

  const onResize = () => {
    if (resizeTimer) clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => {
      resizeTimer = undefined
      refresh()
    }, 200)
  }

  const stop = () => {
    cancel()
    if (resizeTimer) clearTimeout(resizeTimer)
    resizeTimer = undefined
    if (listening) {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('resize', onResize)
      listening = false
    }
    for (const [element, motion] of [...motions]) release(element, motion)
  }

  return {
    add: (source) => {
      sources.add(source)
      if (!listening) {
        listening = true
        document.addEventListener('visibilitychange', refresh)
        window.addEventListener('resize', onResize, { passive: true })
      }
      refresh()
    },
    remove: (source) => {
      sources.delete(source)
      if (sources.size === 0) stop()
      else refresh()
    },
    stop
  }
}

// Recarga do módulo no dev: desliga o laço da versão antiga antes de criar o novo.
const scope = globalThis as GlobalWithEngine
scope[GLOBAL_KEY]?.stop()
const engine = createEngine()
scope[GLOBAL_KEY] = engine

/**
 * Faz rolar sozinho, ida e volta, todo texto cortado dentro de `root` (sem mexer no HTML do React: só move o
 * scroll interno do próprio elemento). Devagar, com pausa no começo e no fim; para no hover e não anima quando
 * o sistema pede menos movimento.
 */
export default function useAutoScrollOverflow(
  root: RefObject<HTMLElement | null>,
  selector = CUT_TEXT_SELECTOR
) {
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const source: Source = { root, selector }
    engine.add(source)
    return () => engine.remove(source)
  }, [root, selector])
}
