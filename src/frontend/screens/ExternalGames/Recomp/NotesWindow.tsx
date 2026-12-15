import { ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faTimes } from '@fortawesome/free-solid-svg-icons'
import './NotesWindow.css'

/**
 * Janela de mensagens de um card de recomp: abre flutuando ao lado do card (à direita, ou à esquerda se não
 * couber), com título e "×". Fecha com Esc, clique fora, rolagem da página ou mudança de tamanho da janela.
 * O card não muda de tamanho. Mesmo padrão na busca de recomps e na página Downloads.
 */
export function NotesWindow({
  anchor,
  cardSelector,
  title,
  onClose,
  children
}: {
  /** Elemento que abriu a janela (botão ou placa); `null` = fechada. */
  anchor: HTMLElement | null
  /** Seletor do card em volta do elemento, para posicionar a janela ao lado dele. */
  cardSelector: string
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const [pos, setPos] = useState<{
    top: number
    left: number
    maxHeight: number
  }>()

  useEffect(() => {
    if (!anchor) {
      setPos(undefined)
      return
    }
    const card = anchor.closest(cardSelector) || anchor
    const rect = card.getBoundingClientRect()
    const width = 360
    const gap = 10
    const left =
      rect.right + gap + width <= window.innerWidth - 8
        ? rect.right + gap
        : Math.max(8, rect.left - gap - width)
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - 220))
    setPos({ top, left, maxHeight: window.innerHeight - top - 16 })
    const close = () => closeRef.current()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (panelRef.current?.contains(target) || anchor.contains(target)) return
      close()
    }
    const onScroll = (event: Event) => {
      if (panelRef.current?.contains(event.target as Node)) return
      close()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', close)
    }
  }, [anchor, cardSelector])

  if (!anchor || !pos) return null
  return createPortal(
    <div
      ref={panelRef}
      className="recompNotesPanel"
      role="dialog"
      aria-label={`Mensagens de ${title}`}
      style={{ top: pos.top, left: pos.left, maxHeight: pos.maxHeight }}
    >
      <div className="recompNotesHeader">
        <strong>{title}</strong>
        <button
          type="button"
          className="recompNotesClose"
          aria-label="Fechar as mensagens"
          onClick={onClose}
        >
          <FontAwesomeIcon icon={faTimes} />
        </button>
      </div>
      <div className="recompNotesBody">{children}</div>
    </div>,
    document.body
  )
}

/** Placa de aviso (triângulo amarelo, borda e "!" pretos): o recomp precisa de uma ação do usuário. */
export function WarningSign({
  onOpen,
  className
}: {
  onOpen: (anchor: HTMLElement) => void
  className?: string
}) {
  return (
    <span
      className={`recompNotesTag alert${className ? ` ${className}` : ''}`}
      title="Este recomp precisa da sua atenção: clique para ler"
      role="button"
      tabIndex={0}
      aria-label="Ver as mensagens deste recomp"
      onClick={(event) => {
        event.stopPropagation()
        onOpen(event.currentTarget)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen(event.currentTarget)
        }
      }}
    >
      <svg viewBox="0 0 64 58" width="26" height="24" aria-hidden="true">
        <path
          d="M32 3 L61 54 H3 Z"
          fill="#f5c518"
          stroke="#111"
          strokeWidth="4.5"
          strokeLinejoin="round"
        />
        <rect x="28.5" y="18" width="7" height="22" rx="3.5" fill="#111" />
        <circle cx="32" cy="47" r="4" fill="#111" />
      </svg>
    </span>
  )
}
