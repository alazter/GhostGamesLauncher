import { useEffect, useState, useSyncExternalStore } from 'react'
import RecompLogo from './RecompLogo'
import RecompPlatformLogo, {
  resolveRecompOriginName
} from './RecompPlatformLogo'
import './RecompLogoCycle.css'

/** Troca entre o logo Recomps e o console de origem a cada 3 segundos. */
const CYCLE_MS = 3000

// Um único relógio para todos os cards (leve e sincronizado): só roda enquanto algum card está na tela.
let showConsole = false
let timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (!timer) {
    timer = setInterval(() => {
      showConsole = !showConsole
      listeners.forEach((notify) => notify())
    }, CYCLE_MS)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer) {
      clearInterval(timer)
      timer = undefined
      showConsole = false
    }
  }
}

const getSnapshot = () => showConsole

type Origin = { origin?: string; originName?: string }

// Console de origem por id de recomp, buscado uma vez só por sessão (instalado ou só no catálogo).
const originCache = new Map<string, Promise<Origin>>()

function loadOrigin(id: string): Promise<Origin> {
  let pending = originCache.get(id)
  if (!pending) {
    pending = (async () => {
      const info = await window.api.recompVersionInfo?.(id).catch(() => null)
      if (info?.origin || info?.originName) {
        return { origin: info.origin, originName: info.originName }
      }
      const list = await window.api
        .recompList?.({ query: id, page: 1, pageSize: 20 })
        .catch(() => undefined)
      const exact = list?.items?.find((item) => item.id === id)
      return { origin: exact?.origin, originName: exact?.originName }
    })()
    originCache.set(id, pending)
  }
  return pending
}

interface Props {
  /** Id do recomp: usado para descobrir o console quando origin/originName não vierem prontos. */
  recompId?: string
  origin?: string
  originName?: string
  size?: number
  className?: string
}

/**
 * Logo da loja Recomps que alterna com o logo do console em que o projeto se baseia (Switch, SNES, N64...),
 * para mostrar de qual console é a ROM que o recomp precisa. Sem console conhecido, fica só o logo Recomps.
 */
export default function RecompLogoCycle({
  recompId,
  origin: givenOrigin,
  originName: givenOriginName,
  size = 16,
  className
}: Props) {
  const known = Boolean(givenOrigin?.trim() || givenOriginName?.trim())
  const [loaded, setLoaded] = useState<Origin>({})
  useEffect(() => {
    if (known || !recompId) return
    let alive = true
    void loadOrigin(recompId).then((result) => {
      if (alive) setLoaded(result)
    })
    return () => {
      alive = false
    }
  }, [known, recompId])
  const origin = known ? givenOrigin : loaded.origin
  const originName = known ? givenOriginName : loaded.originName
  const hasOrigin = Boolean(origin?.trim() || originName?.trim())
  const consoleVisible = useSyncExternalStore(
    hasOrigin ? subscribe : noopSubscribe,
    getSnapshot
  )

  if (!hasOrigin) {
    return <RecompLogo size={size} className={className} title="Recomps" />
  }

  const consoleName = resolveRecompOriginName(origin, originName)
  return (
    <span
      className={`recompLogoCycle${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      title={`Recomps · Console original: ${consoleName} (use a ROM desse console)`}
      role="img"
      aria-label={`Recomps · ${consoleName}`}
    >
      <span
        className={`recompLogoCycleFace${consoleVisible ? '' : ' active'}`}
        aria-hidden="true"
      >
        <RecompLogo size={size} />
      </span>
      <span
        className={`recompLogoCycleFace console${consoleVisible ? ' active' : ''}`}
        aria-hidden="true"
      >
        <RecompPlatformLogo
          origin={origin}
          originName={originName}
          size={Math.round(size * 0.86)}
        />
      </span>
    </span>
  )
}

function noopSubscribe() {
  return () => undefined
}
