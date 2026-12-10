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

type Motion = { position: number; direction: 1 | -1; pause: number }

/** Seletor global (App): todo texto de uma linha cortado com "…" por estilo inline. */
export const INLINE_CUT_TEXT_SELECTOR = '[style*="text-overflow: ellipsis"]'

// Cada elemento é animado por uma instância só (a página e o App podem achar o mesmo texto).
const owners = new WeakMap<HTMLElement, symbol>()

/**
 * Faz rolar sozinho, ida e volta, todo texto cortado dentro de `root` (sem mexer no HTML do React: só move o
 * scroll interno do próprio elemento). Para no hover e não anima quando o sistema pede menos movimento.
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
    let last = performance.now()
    let lastScan = 0

    const scan = () => {
      const found = new Set<HTMLElement>()
      root.current
        ?.querySelectorAll<HTMLElement>(selector)
        .forEach((element) => {
          const claimedBy = owners.get(element)
          if (claimedBy && claimedBy !== owner) return
          if (element.scrollWidth - element.clientWidth > 2) found.add(element)
        })
      // Já em movimento: o "…" virou "clip" no estilo, então o seletor de estilo inline não o acha mais.
      for (const element of motions.keys())
        if (
          element.isConnected &&
          element.scrollWidth - element.clientWidth > 2 &&
          !found.has(element)
        )
          found.add(element)
      for (const element of motions.keys())
        if (!found.has(element)) {
          element.scrollLeft = 0
          element.style.textOverflow = ''
          motions.delete(element)
          owners.delete(element)
        }
      for (const element of found)
        if (!motions.has(element)) {
          motions.set(element, { position: 0, direction: 1, pause: PAUSE })
          owners.set(element, owner)
          // Enquanto rola, o "…" sairia no meio do texto.
          element.style.textOverflow = 'clip'
        }
    }

    const tick = (now: number) => {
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
        if (element.matches(':hover')) continue
        const max = element.scrollWidth - element.clientWidth
        if (motion.pause > 0) motion.pause -= elapsed
        else {
          motion.position += motion.direction * SPEED * (elapsed / 1000)
          if (motion.position >= max) {
            motion.position = max
            motion.direction = -1
            motion.pause = PAUSE
          } else if (motion.position <= 0) {
            motion.position = 0
            motion.direction = 1
            motion.pause = PAUSE
          }
        }
        element.scrollLeft = motion.position
      }
      frame = requestAnimationFrame(tick)
    }

    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      for (const element of motions.keys()) {
        element.scrollLeft = 0
        element.style.textOverflow = ''
        if (owners.get(element) === owner) owners.delete(element)
      }
    }
  }, [root, selector])
}
