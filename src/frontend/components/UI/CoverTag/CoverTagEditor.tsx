import './index.css'
import classNames from 'classnames'
import { CachedImage } from 'frontend/components/UI'
import fallbackImage from 'frontend/assets/heroic_card.jpg'
import {
  COVER_TAG_COLORS,
  COVER_TAG_CORNERS,
  COVER_TAG_MAX_LENGTH,
  CoverTag,
  CoverTagCorner
} from 'frontend/helpers/coverTags'
import CoverTagRibbon from './CoverTagRibbon'

export type OccupiedCorners = Partial<Record<CoverTagCorner, string>>

type Props = {
  value: CoverTag
  onChange: (tag: CoverTag) => void
  coverSrc?: string
  // Faixas que o card já mostra (ex.: NOVO no canto superior direito).
  occupied?: OccupiedCorners
  autoFocus?: boolean
}

const CORNER_LABELS: Record<CoverTagCorner, string> = {
  'top-left': 'Superior esquerdo',
  'top-right': 'Superior direito',
  'bottom-left': 'Inferior esquerdo',
  'bottom-right': 'Inferior direito'
}

export default function CoverTagEditor({
  value,
  onChange,
  coverSrc,
  occupied = {},
  autoFocus = false
}: Props) {
  const update = (patch: Partial<CoverTag>) => onChange({ ...value, ...patch })
  const previewText = value.text.trim() || 'SUA TAG'
  const occupiedBy = occupied[value.corner]
  const isPreset = COVER_TAG_COLORS.some(
    (c) => c.id.toLowerCase() === value.color.toLowerCase()
  )

  return (
    <div className="coverTagEditor">
      <div className="coverTagPreview">
        <CachedImage src={coverSrc || fallbackImage} alt="" />
        {Object.entries(occupied).map(([corner, label]) =>
          label ? (
            <CoverTagRibbon
              key={corner}
              className="previewExisting"
              tag={{
                text: label,
                color: label === 'UPDATE' ? '#ff5500' : '#4f46e5',
                corner: corner as CoverTagCorner
              }}
            />
          ) : null
        )}
        <CoverTagRibbon
          tag={{ ...value, text: previewText }}
          stacked={Boolean(occupiedBy)}
        />
        {COVER_TAG_CORNERS.map((corner) => (
          <button
            key={corner}
            type="button"
            className={classNames('cornerPick', `corner-${corner}`, {
              active: value.corner === corner
            })}
            title={CORNER_LABELS[corner]}
            aria-label={CORNER_LABELS[corner]}
            onClick={() => update({ corner })}
          />
        ))}
      </div>

      <div className="coverTagFields">
        <div>
          <label className="fieldLabel" htmlFor="cover-tag-text">
            Texto da tag
          </label>
          <input
            id="cover-tag-text"
            className="coverTagTextInput"
            value={value.text}
            maxLength={COVER_TAG_MAX_LENGTH}
            placeholder="Ex.: ZERADO, CO-OP, FAVORITO"
            autoFocus={autoFocus}
            onChange={(e) => update({ text: e.target.value })}
          />
          <div className="fieldHint">
            Até {COVER_TAG_MAX_LENGTH} letras. Deixe vazio para remover.
          </div>
        </div>

        <div>
          <span className="fieldLabel">Posição</span>
          <div className="cornerButtons">
            {COVER_TAG_CORNERS.map((corner) => (
              <button
                key={corner}
                type="button"
                className={classNames({ active: value.corner === corner })}
                onClick={() => update({ corner })}
              >
                {CORNER_LABELS[corner]}
              </button>
            ))}
          </div>
          {occupiedBy && (
            <div className="stackNote" style={{ marginTop: 6 }}>
              Esse canto já tem a faixa {occupiedBy}. A sua tag fica numa faixa
              logo abaixo dela, sem cobrir.
            </div>
          )}
        </div>

        <div>
          <span className="fieldLabel">Cor</span>
          <div className="swatches">
            {COVER_TAG_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                title={c.label}
                aria-label={c.label}
                className={classNames('swatch', {
                  active: value.color.toLowerCase() === c.id.toLowerCase()
                })}
                style={{ background: c.id, color: c.id }}
                onClick={() => update({ color: c.id })}
              />
            ))}
            <input
              type="color"
              className={classNames('customColor', { active: !isPreset })}
              title="Outra cor"
              value={value.color}
              onChange={(e) => update({ color: e.target.value })}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
