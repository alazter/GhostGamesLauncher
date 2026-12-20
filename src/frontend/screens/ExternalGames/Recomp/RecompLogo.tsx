import recompLogo from 'frontend/assets/recomp-logo.png'

/** Ícone da loja Recomps (disquete), usado nas pílulas, prateleiras, sugestões e na Biblioteca. */
export default function RecompLogo({
  size = 16,
  className,
  title
}: {
  size?: number
  className?: string
  title?: string
}) {
  return (
    <img
      src={recompLogo}
      alt="Recomps"
      title={title}
      className={className}
      draggable={false}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        objectFit: 'contain',
        borderRadius: Math.max(2, Math.round(size / 8)),
        display: 'inline-block',
        verticalAlign: 'middle',
        flexShrink: 0
      }}
    />
  )
}
