import React, { useEffect, useState, useMemo, useRef } from 'react'
import classNames from 'classnames'
import { observeImageVisibility } from 'frontend/helpers/imageVisibilityObserver'
import {
  canUrlBeAnimated,
  captureStaticFrame,
  checkIsAnimatedImage,
  getCachedFrozenFrame,
  isGhostWindowActive,
  subscribeWindowActivity
} from 'frontend/helpers/animatedCoverFreeze'

const PLACEHOLDER_SRC =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="173" height="275"></svg>'

interface CachedImageProps {
  loading?: React.ImgHTMLAttributes<HTMLImageElement>['loading']
  decoding?: React.ImgHTMLAttributes<HTMLImageElement>['decoding']
  src: string
  fallback?: string | string[]
  hideOnError?: boolean
  className?: string
  priority?: boolean
  onLoad?: (e: React.SyntheticEvent<HTMLImageElement, Event>) => void
  onError?: (e: React.SyntheticEvent<HTMLImageElement, Event>) => void
}

type Props = React.ImgHTMLAttributes<HTMLImageElement> & CachedImageProps

const loadedUrls = new Set<string>()

const shouldCache = (src?: string) => {
  if (!src) return false
  if (src.startsWith('data:')) return false
  if (src.startsWith('imagecache://')) return false
  if (src.startsWith('http://') || src.startsWith('https://')) return true
  if (/^[a-zA-Z]:[\\/]/.test(src)) return true
  if (src.startsWith('file://')) return true
  if (
    src.startsWith('/') &&
    !src.startsWith('/src/') &&
    !src.startsWith('/assets/')
  )
    return true
  return false
}

const getTargetSrc = (sourceUrl: string | undefined) => {
  if (!sourceUrl) return ''
  const cacheEnabled = shouldCache(sourceUrl)
  return cacheEnabled
    ? `imagecache://localhost/${encodeURIComponent(sourceUrl)}`
    : sourceUrl
}

const CachedImage = (props: Props) => {
  const fallbackList = useMemo(() => {
    if (!props.fallback) return []
    const list = Array.isArray(props.fallback)
      ? props.fallback
      : [props.fallback]
    return list.filter(
      (url): url is string => Boolean(url) && typeof url === 'string'
    )
  }, [props.fallback])

  const targetSrc = getTargetSrc(props.src)

  const [fallbackIndex, setFallbackIndex] = useState<number>(-1)
  const [errorHidden, setErrorHidden] = useState<boolean>(false)
  const [reconnectCount, setReconnectCount] = useState<number>(0)

  // Reset candidate index when props.src changes
  useEffect(() => {
    setFallbackIndex(-1)
    setErrorHidden(false)
    setReconnectCount(0)
  }, [props.src, targetSrc])

  const displayCandidate =
    fallbackIndex === -1 ? targetSrc : fallbackList[fallbackIndex] || ''
  const displaySrc =
    fallbackIndex === -1 ? displayCandidate : getTargetSrc(displayCandidate)

  const isAlreadyLoaded = displaySrc ? loadedUrls.has(displaySrc) : false
  const [loaded, setLoaded] = useState<boolean>(isAlreadyLoaded)
  const [isWindowActive, setIsWindowActive] = useState<boolean>(() =>
    isGhostWindowActive()
  )
  const [frozenSrc, setFrozenSrc] = useState<string | null>(null)

  useEffect(() => {
    const nextLoaded = displaySrc ? loadedUrls.has(displaySrc) : false
    setLoaded(nextLoaded)
    setFrozenSrc(null)
  }, [displaySrc])

  useEffect(() => {
    setIsWindowActive(isGhostWindowActive())
    return subscribeWindowActivity(setIsWindowActive)
  }, [])

  // Se loading for explicitamente 'eager' sem flag de priority dinâmica, mantém o elemento ativo permanentemente (ex: modais isolados)
  const isStaticEager = props.loading === 'eager' && !props.priority

  // Prioridade dinâmica ou static eager iniciam como true para exibição instantânea no frame inicial
  const initialInView = Boolean(isStaticEager || props.priority)
  const [isInView, setIsInView] = useState<boolean>(initialInView)
  const imgRef = useRef<HTMLImageElement | null>(null)

  useEffect(() => {
    if (isStaticEager) {
      setIsInView(true)
      return
    }

    const el = imgRef.current
    if (!el) return

    return observeImageVisibility(el, (visible) => {
      setIsInView(visible)
    })
  }, [isStaticEager, displaySrc])

  // Congela capas animadas (WebP animado, GIF, APNG) em um frame estático quando a janela do Ghost perde foco ou fica sobreposta/oculta
  useEffect(() => {
    if (isWindowActive) {
      setFrozenSrc(null)
      return
    }
    if (!isInView || !loaded || !displaySrc || !canUrlBeAnimated(displaySrc)) {
      return
    }

    const cachedFrame = getCachedFrozenFrame(displaySrc)
    if (cachedFrame) {
      setFrozenSrc(cachedFrame)
      return
    }

    let cancelled = false
    void checkIsAnimatedImage(displaySrc).then(async (isAnimated) => {
      if (cancelled || !isAnimated || isGhostWindowActive()) return
      const el = imgRef.current
      if (!el || !el.complete || el.naturalWidth <= 0) return
      const snapshotUrl = await captureStaticFrame(displaySrc, el)
      if (!cancelled && snapshotUrl && !isGhostWindowActive()) {
        setFrozenSrc(snapshotUrl)
      }
    })

    return () => {
      cancelled = true
    }
  }, [isWindowActive, isInView, loaded, displaySrc])

  // Ouvinte do comando global de Reconectar Capas Pendentes
  useEffect(() => {
    const handleReconnect = () => {
      // Reconecta EXCLUSIVAMENTE capas que ainda NÃO carregaram
      if (!loaded && !isAlreadyLoaded) {
        setFallbackIndex(-1)
        setErrorHidden(false)
        setIsInView(true)
        setReconnectCount((c) => c + 1)
      }
    }

    window.addEventListener('heroicReconnectPendingCovers', handleReconnect)
    return () =>
      window.removeEventListener(
        'heroicReconnectPendingCovers',
        handleReconnect
      )
  }, [loaded, isAlreadyLoaded])

  if (errorHidden || (!displaySrc && props.hideOnError)) {
    return null
  }

  const {
    src: _src,
    fallback: _fallback,
    hideOnError: _hideOnError,
    onLoad: _onLoad,
    onError: _onError,
    loading: _loading,
    decoding = 'async',
    priority: _priority,
    ...rest
  } = props

  const activeSrc = isInView
    ? reconnectCount > 0 && displaySrc
      ? `${displaySrc}${displaySrc.includes('?') ? '&' : '?'}reconnect=${reconnectCount}`
      : displaySrc
    : PLACEHOLDER_SRC

  const isShowingFrozen = Boolean(!isWindowActive && isInView && frozenSrc)
  const finalSrc = isShowingFrozen ? frozenSrc! : activeSrc
  const needsAnonymousCors =
    !isShowingFrozen &&
    typeof finalSrc === 'string' &&
    finalSrc.startsWith('imagecache://')

  return (
    <img
      ref={imgRef}
      // IntersectionObserver already gates requests. Once visible, avoid a second
      // native lazy-loading delay inside the library's nested scroll container.
      loading={isInView ? 'eager' : 'lazy'}
      decoding={decoding}
      {...rest}
      crossOrigin={needsAnonymousCors ? 'anonymous' : rest.crossOrigin}
      src={finalSrc}
      onLoad={(e) => {
        if (isShowingFrozen) return
        if (isInView && displaySrc) {
          if (loadedUrls.size >= 5000) {
            const oldest = loadedUrls.values().next().value
            if (oldest !== undefined) loadedUrls.delete(oldest)
          }
          loadedUrls.add(displaySrc)
          setLoaded(true)
        }
        props.onLoad?.(e)
      }}
      onError={(e) => {
        if (isShowingFrozen) {
          setFrozenSrc(null)
          return
        }
        if (props.hideOnError) {
          setErrorHidden(true)
          props.onError?.(e)
          return
        }

        const nextIndex = fallbackIndex + 1
        if (nextIndex < fallbackList.length) {
          setFallbackIndex(nextIndex)
        } else {
          props.onError?.(e)
        }
      }}
      className={classNames(props.className, {
        loaded: loaded || isAlreadyLoaded,
        loading: !loaded && !isAlreadyLoaded
      })}
    />
  )
}

export default CachedImage
