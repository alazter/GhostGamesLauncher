import './index.css'
import { CSSProperties } from 'react'
import classNames from 'classnames'
import { CoverTag, coverTagColors } from 'frontend/helpers/coverTags'

type Props = {
  tag: CoverTag
  // Canto já ocupado por outra faixa: desenha uma faixa paralela mais para dentro.
  stacked?: boolean
  className?: string
}

export default function CoverTagRibbon({ tag, stacked, className }: Props) {
  const colors = coverTagColors(tag.color)
  return (
    <div
      className={classNames(
        'coverTagRibbon',
        `corner-${tag.corner}`,
        { stacked, long: tag.text.length > 7 },
        className
      )}
      style={
        {
          '--cover-tag-bg': colors.background,
          '--cover-tag-glow': colors.glow,
          '--cover-tag-text': colors.text
        } as CSSProperties
      }
      title={tag.text}
    >
      {tag.text}
    </div>
  )
}
