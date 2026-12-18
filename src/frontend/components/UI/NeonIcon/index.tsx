import './index.css'

type Kind = 'left' | 'right' | 'close' | 'external'

const PATHS: Record<Kind, string> = {
  left: 'M15 4 L7 12 L15 20',
  right: 'M9 4 L17 12 L9 20',
  close: 'M6 6 L18 18 M18 6 L6 18',
  // Quadrado com seta saindo (abrir link externo no navegador).
  external:
    'M14 4 H20 V10 M20 4 L11 13 M18 14 V18 A2 2 0 0 1 16 20 H6 A2 2 0 0 1 4 18 V8 A2 2 0 0 1 6 6 H10'
}

/**
 * Ícone de traço com brilho neon no formato do próprio ícone. O brilho são camadas de traço mais
 * largas e transparentes por baixo, sem CSS `filter`: em painéis com backdrop-filter o Electron
 * desenha o drop-shadow como um quadrado escuro em volta do ícone.
 * Acende quando o botão que o contém recebe hover (ou foco de teclado).
 */
export default function NeonIcon({
  kind,
  size = 22
}: {
  kind: Kind
  size?: number
}) {
  const d = PATHS[kind]
  // O brilho passa da caixa do ícone: a área do <svg> é maior (margem de 7 unidades) e a margem
  // negativa mantém o tamanho visual. Assim nada do brilho é cortado em forma de quadrado.
  const pad = (size * 7) / 24
  return (
    <svg
      className="neonIcon"
      width={size + pad * 2}
      height={size + pad * 2}
      viewBox="-7 -7 38 38"
      style={{ margin: -pad, overflow: 'visible', flexShrink: 0 }}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path className="neonIcon__glow neonIcon__glow--halo" d={d} />
      <path className="neonIcon__glow neonIcon__glow--outer" d={d} />
      <path className="neonIcon__glow neonIcon__glow--inner" d={d} />
      <path className="neonIcon__core" d={d} />
    </svg>
  )
}
