import React from 'react'
import '../DownloadManagerItem/index.css'

/**
 * Botões redondos neon dos cards de Downloads. Mesmo tamanho (34px) e mesmo traço em todos os cards
 * (Baixando agora, Na fila, Aguardando, Concluídos), sem caixa nem quadrado em volta.
 */
type ButtonProps = {
  title: string
  ariaLabel?: string
  disabled?: boolean
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
}

const Ring = () => (
  <circle
    cx="19"
    cy="19"
    r="16.5"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
  />
)

export function NeonCloseSvg() {
  return (
    <svg viewBox="0 0 38 38" className="dmNeonBtnSvg">
      <Ring />
      <line
        x1="13.5"
        y1="13.5"
        x2="24.5"
        y2="24.5"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <line
        x1="24.5"
        y1="13.5"
        x2="13.5"
        y2="24.5"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** X vermelho padrão: remove o card da lista. */
export function NeonCloseButton({
  title,
  ariaLabel,
  disabled,
  onClick
}: ButtonProps) {
  return (
    <button
      type="button"
      className="dmNeonCircleBtn dmNeonCancelBtn dmFinishedRemoveBtn"
      title={title}
      aria-label={ariaLabel || title}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation()
        onClick(event)
      }}
    >
      <NeonCloseSvg />
    </button>
  )
}

/** Botão ciano de atualizar (setas em círculo), mesmo tamanho do X. */
export function NeonUpdateButton({
  title,
  ariaLabel,
  disabled,
  onClick
}: ButtonProps) {
  return (
    <button
      type="button"
      className="dmNeonCircleBtn dmNeonPauseBtn dmFinishedRemoveBtn"
      title={title}
      aria-label={ariaLabel || title}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation()
        onClick(event)
      }}
    >
      <svg viewBox="0 0 38 38" className="dmNeonBtnSvg">
        <Ring />
        <path
          d="M25.5 16 A7 7 0 0 0 12.6 15.2"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <polyline
          points="26,11.2 25.6,16.2 20.8,15.4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M12.5 22 A7 7 0 0 0 25.4 22.8"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <polyline
          points="12,26.8 12.4,21.8 17.2,22.6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  )
}

/** Botão ciano de baixar/iniciar (seta para baixo em círculo), mesmo tamanho do X. */
export function NeonDownloadButton({
  title,
  ariaLabel,
  disabled,
  onClick
}: ButtonProps) {
  return (
    <button
      type="button"
      className="dmNeonCircleBtn dmNeonPauseBtn dmFinishedRemoveBtn"
      title={title}
      aria-label={ariaLabel || title}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation()
        onClick(event)
      }}
    >
      <svg viewBox="0 0 38 38" className="dmNeonBtnSvg">
        <Ring />
        <line
          x1="19"
          y1="11.5"
          x2="19"
          y2="23.5"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <polyline
          points="13.8,18.8 19,24 24.2,18.8"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <line
          x1="13"
          y1="27"
          x2="25"
          y2="27"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </svg>
    </button>
  )
}
