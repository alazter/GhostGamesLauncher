import './index.css'
import { faSearch } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { GameInfo } from 'common/types'
import {
  CachedImage,
  SteamGridDBPicker,
  WarningMessage
} from 'frontend/components/UI'
import TextInputWithIconField from 'frontend/components/UI/TextInputWithIconField'
import { DialogContent, DialogFooter } from 'frontend/components/UI/Dialog'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import fallbackImage from 'frontend/assets/heroic_card.jpg'
import useGlobalState from 'frontend/state/GlobalStateV2'
import classNames from 'classnames'
import ContentPaste from '@mui/icons-material/ContentPaste'
import Clear from '@mui/icons-material/Clear'
import CoverTagEditor, {
  OccupiedCorners
} from 'frontend/components/UI/CoverTag/CoverTagEditor'
import { emptyCoverTag } from 'frontend/components/UI/CoverTag/CoverTagDialog'
import { CoverTag, useCoverTagsStore } from 'frontend/helpers/coverTags'

type Props = {
  gameInfo: GameInfo
  backdropClick: () => void
  initialSgdbTarget?: SgdbTarget
  // Faixas que o card já mostra, para a tag personalizada desviar delas.
  occupiedCorners?: OccupiedCorners
}

type SgdbTarget = 'cover' | 'square' | null

export default function EditGameDialog({
  gameInfo,
  backdropClick,
  initialSgdbTarget = null,
  occupiedCorners
}: Props) {
  const { t } = useTranslation('gamepage')
  const navigate = useNavigate()
  const goToAdvancedSettings = () => {
    backdropClick()
    navigate('/settings/advanced')
  }
  const [title, setTitle] = useState(
    gameInfo.overrides?.title || gameInfo.title
  )
  const [artCover, setArtCover] = useState(
    gameInfo.overrides?.art_cover || gameInfo.art_cover
  )
  const [artSquare, setArtSquare] = useState(
    gameInfo.overrides?.art_square || gameInfo.art_square
  )
  const [hasSgdbKey, setHasSgdbKey] = useState(false)
  const [sgdbTarget, setSgdbTarget] = useState<SgdbTarget>(initialSgdbTarget)
  const savedCoverTag = useCoverTagsStore((s) => s.tags[gameInfo.app_name])
  const [coverTag, setCoverTag] = useState<CoverTag>(
    savedCoverTag ?? emptyCoverTag()
  )

  useEffect(() => {
    void window.api.steamgriddb.hasApiKey().then(setHasSgdbKey)
  }, [])

  const handleSave = () => {
    const finalTitle = title.trim() || gameInfo.title
    const finalCover = artCover.trim() || gameInfo.art_cover || ''
    const finalSquare = artSquare.trim() || gameInfo.art_square || ''

    useCoverTagsStore
      .getState()
      .setTag(gameInfo.app_name, coverTag.text.trim() ? coverTag : undefined)

    window.api.setGameMetadataOverride({
      appName: gameInfo.app_name,
      title: finalTitle,
      art_cover: finalCover,
      art_square: finalSquare
    })

    try {
      const prevOverrides = useGlobalState.getState().gameOverrides
      const nextOverrides = {
        ...prevOverrides,
        [gameInfo.app_name]: {
          ...prevOverrides[gameInfo.app_name],
          title: finalTitle,
          art_cover: finalCover,
          art_square: finalSquare,
          is_manual: true
        }
      }
      useGlobalState.getState().setGameOverrides(nextOverrides)
    } catch (err) {
      console.error('Error syncing frontend overrides in EditGameDialog:', err)
    }

    backdropClick()
  }

  const handleReset = () => {
    // Restore the form to the game's original values. Saving from this state
    // sends empty fields to the backend, which removes the override entry.
    setTitle(gameInfo.title)
    setArtCover('')
    setArtSquare('')
  }

  const hasOverride = Boolean(gameInfo.overrides)

  async function handlePasteFromClipboard(target: 'cover' | 'square') {
    const text = (await navigator.clipboard.readText()).trim()
    if (!text) return
    if (target === 'cover') setArtCover(text)
    else setArtSquare(text)
  }

  const openSgdbPicker = (target: 'cover' | 'square') => {
    if (!hasSgdbKey) return
    setSgdbTarget(target)
  }

  return (
    <div className="EditGameDialog">
      <DialogContent>
        <div className="editGameGrid">
          <div className="editGameForm">
            <details className="advancedFields">
              <summary>{t('edit-game.advanced', 'Advanced')}</summary>
              <TextInputWithIconField
                label={t('edit-game.info.cover', 'Cover Image')}
                placeholder={t(
                  'edit-game.placeholder.image',
                  'Paste an image URL'
                )}
                onChange={setArtCover}
                htmlId="edit-game-cover"
                value={artCover}
                icon={artCover ? <Clear /> : <ContentPaste />}
                onIconClick={() =>
                  artCover ? setArtCover('') : handlePasteFromClipboard('cover')
                }
              />
              <TextInputWithIconField
                label={t('edit-game.info.square', 'Square Image')}
                placeholder={t(
                  'edit-game.placeholder.image',
                  'Paste an image URL'
                )}
                onChange={setArtSquare}
                htmlId="edit-game-square"
                value={artSquare}
                icon={artSquare ? <Clear /> : <ContentPaste />}
                onIconClick={() =>
                  artSquare
                    ? setArtSquare('')
                    : handlePasteFromClipboard('square')
                }
              />
            </details>
            {!hasSgdbKey && (
              <WarningMessage>
                {t(
                  'edit-game.sgdb.no-key-prefix',
                  'To search SteamGridDB for cover art, add an API key in'
                )}{' '}
                <a
                  role="button"
                  tabIndex={0}
                  onClick={goToAdvancedSettings}
                  className="sgdbWarningLink"
                >
                  {t('edit-game.sgdb.no-key-link', 'Settings → Advanced')}
                </a>
                .
              </WarningMessage>
            )}
            {sgdbTarget && (
              <SteamGridDBPicker
                initialTitle={title}
                mode={sgdbTarget === 'cover' ? 'heroes' : 'grids'}
                hideCloseButton={false}
                onClose={() => setSgdbTarget(null)}
                onSelect={(url: string) => {
                  if (sgdbTarget === 'cover') setArtCover(url)
                  else setArtSquare(url)
                  setSgdbTarget(null)
                }}
              />
            )}
            <details className="coverTagSection" open={Boolean(savedCoverTag)}>
              <summary>Tag na capa</summary>
              <CoverTagEditor
                value={coverTag}
                onChange={setCoverTag}
                coverSrc={
                  artSquare ||
                  gameInfo.art_square ||
                  gameInfo.art_cover ||
                  undefined
                }
                occupied={occupiedCorners}
              />
            </details>
          </div>
          <div className="imageIcons">
            <div className="previewItem">
              <span className="previewLabel">
                {t('edit-game.cover', 'Cover Art')}
              </span>
              <div
                className={classNames('appImageContainer', { hasSgdbKey })}
                onClick={() => openSgdbPicker('cover')}
              >
                <CachedImage
                  className={classNames('appImage')}
                  src={artCover || gameInfo.art_cover || fallbackImage}
                />
                {hasSgdbKey && (
                  <div className="imageHoverOverlay">
                    <FontAwesomeIcon icon={faSearch} size="3x" />
                  </div>
                )}
              </div>
            </div>
            <div className="previewItem">
              <span className="previewLabel">
                {t('edit-game.square', 'Square Art')}
              </span>
              <div
                className={classNames('appImageContainer', { hasSgdbKey })}
                onClick={() => openSgdbPicker('square')}
              >
                <CachedImage
                  className={classNames('appImage square')}
                  src={
                    artSquare ||
                    gameInfo.art_square ||
                    gameInfo.art_cover ||
                    fallbackImage
                  }
                />
                {hasSgdbKey && (
                  <div className="imageHoverOverlay">
                    <FontAwesomeIcon icon={faSearch} size="3x" />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
      <DialogFooter>
        {hasOverride && (
          <button
            type="button"
            onClick={handleReset}
            className="button is-secondary"
          >
            {t('edit-game.reset', 'Reset to default')}
          </button>
        )}
        <button onClick={handleSave} className="button is-success">
          {t('button.finish', 'Finish')}
        </button>
      </DialogFooter>
    </div>
  )
}
