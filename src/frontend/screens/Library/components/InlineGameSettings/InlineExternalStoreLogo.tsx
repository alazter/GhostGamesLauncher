import { useEffect, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faDownload,
  faGamepad,
  faShieldAlt,
  faStore
} from '@fortawesome/free-solid-svg-icons'
import ankerLogo from 'frontend/assets/ankergames-logo.png'
import astralGamesLogo from 'frontend/assets/astralgames-logo.png'
import kryotoLogo from 'frontend/assets/kryoto-logo.png'
import onlineFixLogo from 'frontend/assets/onlinefix-logo.png'
import steamripLogo from 'frontend/assets/steamrip-logo.png'
import steamUndergroundLogo from 'frontend/assets/steamunderground-logo.png'
import zeiGamesLogo from 'frontend/assets/zeigames-logo.png'
import RecompLogo from 'frontend/screens/ExternalGames/Recomp/RecompLogo'
import {
  type InlineBundledStoreAsset,
  resolveInlineExternalStoreBrand
} from './inlineExternalStoreBrand'

const BUNDLED_ASSETS: Record<InlineBundledStoreAsset, string> = {
  steamrip: steamripLogo,
  anker: ankerLogo,
  onlinefix: onlineFixLogo,
  kryoto: kryotoLogo,
  astralgames: astralGamesLogo,
  zeigames: zeiGamesLogo,
  steamunderground: steamUndergroundLogo
}

interface InlineExternalStoreLogoProps {
  providerId?: string
  providerName?: string
  iconUrl?: string
  size?: number
}

export default function InlineExternalStoreLogo({
  providerId,
  providerName,
  iconUrl,
  size = 18
}: InlineExternalStoreLogoProps) {
  const [remoteFailed, setRemoteFailed] = useState(false)
  useEffect(() => {
    setRemoteFailed(false)
  }, [iconUrl, providerId, providerName])

  const brand = resolveInlineExternalStoreBrand(
    providerId,
    providerName,
    iconUrl
  )

  if (brand.kind === 'asset') {
    const src = BUNDLED_ASSETS[brand.asset]
    if (brand.wide) {
      return (
        <img
          src={src}
          alt={brand.alt}
          style={{
            height: `${size}px`,
            width: 'auto',
            maxWidth: `${Math.round(size * 4.5)}px`,
            objectFit: 'contain',
            display: 'block'
          }}
        />
      )
    }
    return (
      <img
        src={src}
        alt={brand.alt}
        style={{
          width: `${size}px`,
          height: `${size}px`,
          borderRadius: brand.rounded ? '50%' : '4px',
          objectFit: brand.rounded ? 'cover' : 'contain',
          display: 'block'
        }}
      />
    )
  }

  if (brand.kind === 'recomp') {
    return <RecompLogo size={size} />
  }

  if (brand.kind === 'gamebounty') {
    if (iconUrl?.startsWith('https://') && !remoteFailed) {
      return (
        <img
          src={iconUrl}
          alt={providerName || 'GameBounty'}
          onError={() => setRemoteFailed(true)}
          style={{
            width: `${size}px`,
            height: `${size}px`,
            borderRadius: '50%',
            objectFit: 'contain',
            display: 'block'
          }}
        />
      )
    }
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        aria-hidden="true"
        style={{ display: 'block' }}
      >
        <circle
          cx="12"
          cy="12"
          r="11"
          fill="#090c12"
          stroke="#2c3547"
          strokeWidth="1.5"
        />
        <polygon points="12,6 17.5,16 6.5,16" fill="#ffffff" />
      </svg>
    )
  }

  if (brand.kind === 'glyph') {
    const icon =
      brand.glyph === 'shield'
        ? faShieldAlt
        : brand.glyph === 'download'
          ? faDownload
          : faGamepad
    return (
      <FontAwesomeIcon
        icon={icon}
        style={{ color: brand.color, fontSize: `${Math.max(14, size - 2)}px` }}
      />
    )
  }

  if (brand.kind === 'remote' && !remoteFailed) {
    return (
      <img
        src={brand.src}
        alt={providerName || ''}
        onError={() => setRemoteFailed(true)}
        style={{
          width: `${size}px`,
          height: `${size}px`,
          borderRadius: '4px',
          objectFit: 'contain',
          display: 'block'
        }}
      />
    )
  }

  return <FontAwesomeIcon icon={faStore} />
}
