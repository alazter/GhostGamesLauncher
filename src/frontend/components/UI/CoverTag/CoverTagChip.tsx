import './index.css'
import { CSSProperties } from 'react'
import { CoverTag, coverTagColors } from 'frontend/helpers/coverTags'

// Versão em etiqueta da tag da capa, para a biblioteca em lista.
export default function CoverTagChip({ tag }: { tag: CoverTag }) {
  const colors = coverTagColors(tag.color)
  return (
    <span
      className="coverTagChip"
      style={
        {
          '--cover-tag-bg': colors.background,
          '--cover-tag-glow': colors.glow,
          '--cover-tag-text': colors.text
        } as CSSProperties
      }
    >
      {tag.text}
    </span>
  )
}
