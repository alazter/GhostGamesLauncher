import { useEffect, useRef, useState } from 'react'
import type { SpotlightGameItem } from 'common/types/plugins'
import { DEFAULT_HOME_SPOTLIGHT_GAMES } from 'common/defaultHomeContent'
import './spotlightArtwork.css'

type ArtworkMode = 'fill' | 'framed-wide' | 'framed-portrait'

const MAX_UPSCALE = 1.5

/**
 * Art is only stretched edge to edge when it is already wide and sharp enough
 * for the banner. Anything else (small or portrait covers) is shown whole and
 * crisp over a blurred copy of itself, so nothing gets cut or pixelated.
 */
function pickMode(
  width: number,
  height: number,
  bannerWidth: number,
  bannerHeight: number
): ArtworkMode {
  if (!width || !height) return 'framed-portrait'
  const imageRatio = width / height
  if (imageRatio < 1.15) return 'framed-portrait'
  const bannerRatio =
    bannerWidth && bannerHeight ? bannerWidth / bannerHeight : 2.8
  const ratioMismatch = Math.abs(imageRatio / bannerRatio - 1)
  const sharpEnough = width >= bannerWidth * 0.85
  return sharpEnough && ratioMismatch <= 0.22 ? 'fill' : 'framed-wide'
}

export function spotlightImageSources(spotlight: SpotlightGameItem): string[] {
  return [spotlight.backdropUrl, spotlight.game?.coverUrl].filter(
    (source, index, all): source is string =>
      !!source && all.indexOf(source) === index
  )
}

/**
 * Older cached home content may carry a description copied from a default
 * spotlight that belongs to another game; drop it when the titles differ.
 */
export function spotlightDescription(spotlight: SpotlightGameItem): string {
  const description = spotlight.game?.description?.trim() || ''
  const borrowed = DEFAULT_HOME_SPOTLIGHT_GAMES.some(
    (fallback) =>
      fallback.game.description === description &&
      fallback.title !== spotlight.title
  )
  if (description && !borrowed) return description
  return `${spotlight.title} está disponível com instalador completo, suporte a atualizações e backup de saves GhostShield.`
}

export default function SpotlightArtwork({
  spotlight
}: {
  spotlight: SpotlightGameItem
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState<string[]>([])
  const [loaded, setLoaded] = useState<{
    source: string
    mode: ArtworkMode
    width: number
    height: number
  }>()

  const source = spotlightImageSources(spotlight).find(
    (candidate) => !failed.includes(candidate)
  )

  useEffect(() => {
    setFailed([])
  }, [spotlight.id])

  const current = loaded && loaded.source === source ? loaded : undefined
  const mode = current?.mode
  // Small art may grow a little to stay legible, never enough to turn blurry.
  const imageStyle =
    current && mode !== 'fill'
      ? {
          maxWidth: `min(var(--spotlight-max-width), ${Math.round(current.width * MAX_UPSCALE)}px)`,
          maxHeight: `min(var(--spotlight-max-height), ${Math.round(current.height * MAX_UPSCALE)}px)`
        }
      : undefined

  return (
    <div
      ref={containerRef}
      className={`spotlightArtwork${mode ? ` spotlightArtwork--${mode}` : ''}`}
    >
      {source && (
        <>
          <div
            className="spotlightArtworkAmbient"
            style={{ backgroundImage: `url("${source}")` }}
          />
          <img
            key={source}
            className="spotlightArtworkImage"
            src={source}
            alt=""
            style={imageStyle}
            onLoad={({ currentTarget }) => {
              const banner = containerRef.current
              setLoaded({
                source,
                width: currentTarget.naturalWidth,
                height: currentTarget.naturalHeight,
                mode: pickMode(
                  currentTarget.naturalWidth,
                  currentTarget.naturalHeight,
                  banner?.clientWidth || 0,
                  banner?.clientHeight || 0
                )
              })
            }}
            onError={() => setFailed((previous) => [...previous, source])}
          />
        </>
      )}
      <div className="spotlightArtworkShade" />
    </div>
  )
}
