import { useState } from 'react'
import { DialogContent, DialogFooter } from 'frontend/components/UI/Dialog'
import {
  COVER_TAG_COLORS,
  CoverTag,
  useCoverTagsStore
} from 'frontend/helpers/coverTags'
import CoverTagEditor, { OccupiedCorners } from './CoverTagEditor'

type Props = {
  appName: string
  coverSrc?: string
  occupied?: OccupiedCorners
  onClose: () => void
}

export const emptyCoverTag = (): CoverTag => ({
  text: '',
  color: COVER_TAG_COLORS[0].id,
  corner: 'top-left'
})

export default function CoverTagDialog({
  appName,
  coverSrc,
  occupied,
  onClose
}: Props) {
  const current = useCoverTagsStore((s) => s.tags[appName])
  const setTag = useCoverTagsStore((s) => s.setTag)
  const [draft, setDraft] = useState<CoverTag>(current ?? emptyCoverTag())

  const save = () => {
    setTag(appName, draft.text.trim() ? draft : undefined)
    onClose()
  }

  const remove = () => {
    setTag(appName, undefined)
    onClose()
  }

  return (
    <div className="CoverTagDialog">
      <DialogContent>
        <CoverTagEditor
          value={draft}
          onChange={setDraft}
          coverSrc={coverSrc}
          occupied={occupied}
          autoFocus
        />
      </DialogContent>
      <DialogFooter>
        {current && (
          <button
            type="button"
            className="button is-secondary"
            onClick={remove}
          >
            Remover tag
          </button>
        )}
        <button type="button" className="button is-secondary" onClick={onClose}>
          Cancelar
        </button>
        <button type="button" className="button is-success" onClick={save}>
          Salvar
        </button>
      </DialogFooter>
    </div>
  )
}
