import type { BrowserWindow } from 'electron'
import { setFlagsFromString } from 'v8'
import { runInNewContext } from 'vm'
import { clearImageMemoryCache } from './images_cache'

/** Espera a janela ficar escondida um pouco, para não pesar em quem só alternou de janela. */
const SETTLE_MS = 8000
/** Aberto direto na bandeja (com o Windows): espera a biblioteca terminar de carregar. */
const STARTUP_SETTLE_MS = 60000

let collect: (() => void) | undefined

/** O coletor de lixo do V8: sem pedir, o Node em repouso fica minutos sem devolver a memória ao Windows. */
const collectGarbage = () => {
  if (!collect) {
    setFlagsFromString('--expose-gc')
    collect = runInNewContext('gc') as () => void
  }
  collect()
}

/**
 * Com o Ghost na bandeja ou minimizado, devolve a memória que só serve à tela aberta: a cache de capas em RAM (as
 * capas continuam no disco e voltam para a RAM ao reabrir) e o que sobrou de montar a biblioteca.
 */
export function releaseMemoryWhenHidden(window: BrowserWindow): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => clearTimeout(timer)
  const schedule = (delay: number) => {
    cancel()
    timer = setTimeout(() => {
      if (window.isDestroyed()) return
      if (window.isVisible() && !window.isMinimized()) return
      clearImageMemoryCache()
      try {
        collectGarbage()
      } catch {
        // Sem acesso ao coletor: o V8 libera sozinho, só que mais tarde.
      }
    }, delay)
    timer.unref()
  }
  window.on('hide', () => schedule(SETTLE_MS))
  window.on('minimize', () => schedule(SETTLE_MS))
  window.on('show', cancel)
  window.on('restore', cancel)
  window.on('closed', cancel)
  schedule(STARTUP_SETTLE_MS)
}
