import './AutoScroll.css'
import { AUTO_SCROLL_SPEED } from 'frontend/hooks/useAutoScrollOverflow'
import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState
} from 'react'

type Props = {
  children: ReactNode
  /** Rola de cima para baixo (caixas de várias linhas); o padrão é da esquerda para a direita (uma linha). */
  vertical?: boolean
  className?: string
  title?: string
}

/**
 * Texto que não cabe no espaço rola sozinho, devagar, ida e volta, para dar para ler o que ficaria cortado.
 * Para no hover (para ler com calma) e não anima quando o sistema pede menos movimento.
 * Quando o texto cabe, fica parado como um texto normal.
 */
export default function AutoScroll({
  children,
  vertical = false,
  className = '',
  title
}: Props) {
  const outer = useRef<HTMLSpanElement>(null)
  const inner = useRef<HTMLSpanElement>(null)
  const [distance, setDistance] = useState(0)

  useLayoutEffect(() => {
    const box = outer.current
    const content = inner.current
    if (!box || !content) return
    const measure = () => {
      const hidden = vertical
        ? content.scrollHeight - box.clientHeight
        : content.scrollWidth - box.clientWidth
      setDistance(hidden > 2 ? Math.ceil(hidden) : 0)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    observer.observe(content)
    return () => observer.disconnect()
  }, [vertical, children])

  // Mesma velocidade de leitura do resto do app (~12 px/s): o trajeto ocupa 76% de cada ida (o resto é pausa
  // no começo e no fim), com mínimo de 5 s para texto quase cabendo não dar "tranco".
  const style = {
    '--auto-scroll-distance': `-${distance}px`,
    '--auto-scroll-duration': `${Math.max(5, distance / AUTO_SCROLL_SPEED / 0.76).toFixed(2)}s`
  } as CSSProperties

  return (
    <span
      ref={outer}
      className={`autoScroll${vertical ? ' vertical' : ''}${className ? ` ${className}` : ''}`}
      style={style}
      title={title}
    >
      <span
        ref={inner}
        className={`autoScrollInner${distance ? ' moving' : ''}`}
      >
        {children}
      </span>
    </span>
  )
}
