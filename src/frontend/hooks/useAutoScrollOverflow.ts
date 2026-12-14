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

const SPEED = 22 // px por segundo: devagar o bastante para ler
const PAUSE = 1400 // ms parado no começo e no fim
const RESCAN = 1000 // ms entre buscas por textos cortados novos

type Motion = {
  position: number
  direction: 1 | -1
  pause: number
  max: number
}

/** Seletor global (App): todo texto de uma linha cortado com "…" por estilo inline. */
export const INLINE_CUT_TEXT_SELECTOR = '[style*="text-overflow: ellipsis"]'

// Cada elemento é animado por uma instância só (a página e o App podem achar o mesmo texto).
const owners = new WeakMap<HTMLElement, symbol>()

/**
 * Faz rolar sozinho, ida e volta, todo texto cortado dentro de `root` (sem mexer no HTML do React: só move o
 * scroll interno do próprio elemento). Para no hover e não anima quando o sistema pede menos movimento.
 *
 * IMPORTANTE (anti-layout-thrashing): leituras de layout (`scrollWidth`/`clientWidth`) ocorrem em lote apenas
 * durante o `scan()` (1x/s e no resize) e o valor `max` fica em cache — o loop `requestAnimationFrame` NUNCA
 * intercala leitura e escrita de layout a 60–144 FPS e pausa automaticamente quando não há textos rolando ou
 * a janela está oculta.
 */
export default function useAutoScrollOverflow(
  root: RefObject<HTMLElement | null>,
  selector = CUT_TEXT_SELECTOR
) {
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const motions = new Map<HTMLElement, Motion>()
    const owner = Symbol('autoscroll')
    let frame = 0
    let idleTimer: ReturnType<typeof setTimeout> | undefined
    let resizeTimer: ReturnType<typeof setTimeout> | undefined
    let last = performance.now()
    let lastScan = 0
    let disposed = false

    const scheduleNext = () => {
      if (disposed || frame || idleTimer) return
      if (document.hidden) return
      if (motions.size > 0) {
        last = performance.now()
        frame = requestAnimationFrame(tick)
      } else {
        idleTimer = setTimeout(() => {
          idleTimer = undefined
          if (disposed || document.hidden) return
          scan()
          scheduleNext()
        }, RESCAN)
      }
    }

    const scan = () => {
      // Passo 1: somente LEITURAS de layout (zero escrita -> zero layout thrashing).
      const measured = new Map<HTMLElement, number>()
      root.current
        ?.querySelectorAll<HTMLElement>(selector)
        .forEach((element) => {
          const claimedBy = owners.get(element)
          if (claimedBy && claimedBy !== owner) return
          const overflow = element.scrollWidth - element.clientWidth
          if (overflow > 2) measured.set(element, overflow)
        })
      // Já em movimento: o "…" virou "clip" no estilo, então o seletor de estilo inline não o acha mais.
      for (const element of motions.keys()) {
        if (!element.isConnected || measured.has(element)) continue
        const overflow = element.scrollWidth - element.clientWidth
        if (overflow > 2) measured.set(element, overflow)
      }

      // Passo 2: somente ESCRITAS no DOM.
      for (const element of motions.keys()) {
        if (!measured.has(element)) {
          element.scrollLeft = 0
          element.style.textOverflow = ''
          motions.delete(element)
          owners.delete(element)
        }
      }
      for (const [element, max] of measured) {
        const existing = motions.get(element)
        if (existing) {
          existing.max = max
          if (existing.position > max) existing.position = max
        } else {
          motions.set(element, { position: 0, direction: 1, pause: PAUSE, max })
          owners.set(element, owner)
          // Enquanto rola, o "…" sairia no meio do texto.
          element.style.textOverflow = 'clip'
        }
      }
    }

    const tick = (now: number) => {
      frame = 0
      if (disposed || document.hidden) return
      const elapsed = Math.min(64, now - last)
      last = now
      if (now - lastScan > RESCAN) {
        lastScan = now
        scan()
      }
      for (const [element, motion] of motions) {
        if (!element.isConnected) {
          motions.delete(element)
          continue
        }
        if (motion.max <= 2) continue
        if (motion.pause > 0) {
          motion.pause -= elapsed
          continue
        }
        if (element.matches(':hover')) continue
        motion.position += motion.direction * SPEED * (elapsed / 1000)
        if (motion.position >= motion.max) {
          motion.position = motion.max
          motion.direction = -1
          motion.pause = PAUSE
        } else if (motion.position <= 0) {
          motion.position = 0
          motion.direction = 1
          motion.pause = PAUSE
        }
        element.scrollLeft = motion.position
      }
      scheduleNext()
    }

    const onVisibility = () => {
      if (document.hidden) {
        if (frame) {
          cancelAnimationFrame(frame)
          frame = 0
        }
        if (idleTimer) {
          clearTimeout(idleTimer)
          idleTimer = undefined
        }
      } else {
        lastScan = performance.now()
        scan()
        scheduleNext()
      }
    }

    const onResize = () => {
      if (resizeTimer) clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => {
        resizeTimer = undefined
        if (disposed || document.hidden) return
        lastScan = performance.now()
        scan()
        scheduleNext()
      }, 200)
    }

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('resize', onResize, { passive: true })
    lastScan = performance.now()
    scan()
    scheduleNext()

    return () => {
      disposed = true
      if (frame) cancelAnimationFrame(frame)
      if (idleTimer) clearTimeout(idleTimer)
      if (resizeTimer) clearTimeout(resizeTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('resize', onResize)
      for (const element of motions.keys()) {
        element.scrollLeft = 0
        element.style.textOverflow = ''
        if (owners.get(element) === owner) owners.delete(element)
      }
    }
  }, [root, selector])
}
