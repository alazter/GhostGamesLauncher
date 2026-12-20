import React from 'react'
import {
  RECOMP_ORIGIN_BY_ID,
  RECOMP_ORIGINS_REGISTRY
} from 'common/recompOrigins'

/** Nomes oficiais de fallback para todas as 38+ plataformas do catálogo RecompLauncher. */
export const RECOMP_ORIGIN_NAMES: Record<string, string> = Object.fromEntries(
  RECOMP_ORIGINS_REGISTRY.map((item) => [
    item.id,
    item.id === 'other' ? 'Outros' : item.name
  ])
)

export function resolveRecompOriginName(
  origin?: string,
  originName?: string
): string {
  const trimmed = originName?.trim()
  if (trimmed) return trimmed
  const key = (origin || '').trim().toLowerCase()
  return RECOMP_ORIGIN_NAMES[key] || (origin ? origin.toUpperCase() : 'Console')
}

/**
 * Tom de azul (matiz HSL) do card de fonte de um recomp, por plataforma de origem: projetos do mesmo jogo para
 * plataformas diferentes (ex.: BotW de Switch e de Wii U) ficam com azuis diferentes, e a mesma plataforma tem sempre
 * o mesmo azul em qualquer jogo. 213 é o azul padrão de antes (Switch).
 */
export function resolveRecompOriginHue(origin?: string): number {
  const key = (origin || '').trim().toLowerCase()
  const meta = RECOMP_ORIGIN_BY_ID[key]
  if (meta) return meta.hue
  // Plataforma sem tom fixo: um azul estável derivado do nome (entre 186 e 240).
  let hash = 0
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return key ? 186 + (hash % 55) : 213
}

/** Cor de destaque oficial da plataforma de origem para selos/tags de Recomp. */
export function resolveRecompOriginAccent(origin?: string): string {
  const key = (origin || '').trim().toLowerCase()
  return RECOMP_ORIGIN_BY_ID[key]?.accent || '#00e5ff'
}

interface Props {
  origin?: string
  originName?: string
  size?: number
}

/**
 * Logo vetorial oficial da plataforma de origem de um Recomp (Switch, Switch 2, 3DS, N64,
 * GameCube, Wii U, PlayStation, Xbox, Dreamcast, SNES, etc.).
 */
export default function RecompPlatformLogo({
  origin,
  originName,
  size = 18
}: Props) {
  const key = (origin || '').trim().toLowerCase()
  const label = resolveRecompOriginName(origin, originName)
  const common: React.SVGProps<SVGSVGElement> = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    role: 'img',
    'aria-label': label,
    style: { display: 'block', flexShrink: 0 }
  }

  // Nintendo Switch
  if (key === 'switch') {
    return (
      <svg {...common}>
        {/* Joy-Con esquerdo (contorno) */}
        <path
          d="M7.5 3.25H10.5V20.75H7.5C5.15 20.75 3.25 18.85 3.25 16.5V7.5C3.25 5.15 5.15 3.25 7.5 3.25Z"
          fill="none"
          stroke="#e60012"
          strokeWidth="2.1"
          strokeLinejoin="round"
        />
        <circle cx="7.1" cy="8.5" r="1.55" fill="#e60012" />
        {/* Joy-Con direito (sólido) */}
        <path
          d="M13.5 2.2H16.5C19.43 2.2 21.8 4.57 21.8 7.5V16.5C21.8 19.43 19.43 21.8 16.5 21.8H13.5V2.2Z"
          fill="#e60012"
        />
        <circle cx="17.3" cy="14.2" r="1.65" fill="#14181e" />
      </svg>
    )
  }

  // Nintendo Switch 2 (Joy-Cons + selo "2" oficial)
  if (key === 'switch2') {
    return (
      <svg {...common}>
        <path
          d="M5.6 2.9H8.1V17.4H5.6C3.78 17.4 2.3 15.92 2.3 14.1V6.2C2.3 4.38 3.78 2.9 5.6 2.9Z"
          fill="none"
          stroke="#e60012"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <circle cx="5.4" cy="7.2" r="1.25" fill="#e60012" />
        <path
          d="M10.2 2H12.7C15 2 16.85 3.85 16.85 6.15V14.15C16.85 16.45 15 18.3 12.7 18.3H10.2V2Z"
          fill="#e60012"
        />
        <circle cx="13.2" cy="11.7" r="1.35" fill="#14181e" />
        {/* Selo "2" em destaque */}
        <rect
          x="13.2"
          y="12.2"
          width="9.8"
          height="10.8"
          rx="2.6"
          fill="#e60012"
          stroke="#14181e"
          strokeWidth="1.2"
        />
        <path
          d="M16 15.5C16 14.5 16.8 13.9 18.1 13.9C19.3 13.9 20.1 14.5 20.1 15.5C20.1 16.4 19.6 17 18.4 17.8L16.3 19.2V20.6H20.3V19.3H18.1L19.4 18.4C20.7 17.5 21.4 16.6 21.4 15.4C21.4 13.8 20.1 12.7 18.1 12.7C16.1 12.7 14.8 13.8 14.8 15.5H16Z"
          fill="#fff"
          transform="translate(-0.1 0.6) scale(0.95)"
        />
      </svg>
    )
  }

  // Nintendo 3DS
  if (key === '3ds') {
    return (
      <svg {...common}>
        <rect
          x="2.2"
          y="2.5"
          width="19.6"
          height="9.4"
          rx="2.2"
          fill="#ce181e"
        />
        <rect x="5.3" y="4.3" width="13.4" height="5.8" rx="1" fill="#14181e" />
        <rect
          x="2.8"
          y="13.1"
          width="18.4"
          height="8.4"
          rx="2.2"
          fill="#e2e8f0"
        />
        <rect
          x="6.6"
          y="14.6"
          width="10.8"
          height="5.4"
          rx="0.9"
          fill="#14181e"
        />
        <circle cx="4.6" cy="17.3" r="1" fill="#ce181e" />
        <circle cx="19.4" cy="17.3" r="0.9" fill="#ce181e" />
      </svg>
    )
  }

  // Nintendo DS
  if (key === 'ds') {
    return (
      <svg {...common}>
        <rect
          x="3"
          y="2.6"
          width="12.5"
          height="9"
          rx="1.8"
          fill="none"
          stroke="#cbd5e1"
          strokeWidth="2"
        />
        <rect
          x="8.5"
          y="12.4"
          width="12.5"
          height="9"
          rx="1.8"
          fill="#60a5fa"
        />
      </svg>
    )
  }

  // Wii U
  if (key === 'wiiu') {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#009ac7" />
        <path
          d="M7.5 6.8V13.4C7.5 15.9 9.5 17.7 12 17.7C14.5 17.7 16.5 15.9 16.5 13.4V6.8H13.8V13.3C13.8 14.4 13 15.1 12 15.1C11 15.1 10.2 14.4 10.2 13.3V6.8H7.5Z"
          fill="#fff"
        />
      </svg>
    )
  }

  // Wii
  if (key === 'wii') {
    return (
      <svg {...common}>
        <rect x="2" y="2" width="20" height="20" rx="5" fill="#38bdf8" />
        <path
          d="M5 7.5L7.4 16.5H9.5L11.2 10.6L12.9 16.5H15L17.4 7.5H15.2L13.9 13.4L12.2 7.5H10.2L8.5 13.4L7.2 7.5H5Z"
          fill="#0f172a"
        />
        <circle cx="19" cy="8.2" r="1.15" fill="#0f172a" />
        <rect
          x="18.1"
          y="10.4"
          width="1.8"
          height="6.1"
          rx="0.7"
          fill="#0f172a"
        />
      </svg>
    )
  }

  // GameCube
  if (key === 'gc') {
    return (
      <svg {...common}>
        <polygon points="12,2 21,7 12,12 3,7" fill="#9b8cff" />
        <polygon points="3,7 12,12 12,22 3,17" fill="#6a5acd" />
        <polygon points="21,7 21,17 12,22 12,12" fill="#4f3fb8" />
        <polygon points="12,6.2 16.8,8.9 12,11.6 7.2,8.9" fill="#14181e" />
        <polygon points="12,12.8 17.2,9.8 17.2,15.3 12,18.3" fill="#14181e" />
        <polygon points="12,14.8 15.4,12.9 15.4,14.7 12,16.6" fill="#9b8cff" />
      </svg>
    )
  }

  // Nintendo 64
  if (key === 'n64') {
    return (
      <svg {...common}>
        <polygon points="3.5,5.5 7.8,3.5 7.8,19.5 3.5,17.5" fill="#009f4d" />
        <polygon points="7.8,3.5 16.2,13 16.2,20.5 7.8,11" fill="#ffd100" />
        <polygon
          points="16.2,4.5 20.5,6.5 20.5,18.5 16.2,20.5"
          fill="#0066b3"
        />
        <polygon points="7.8,11 11.4,9.3 11.4,17.8 7.8,19.5" fill="#e4002b" />
      </svg>
    )
  }

  // Super Nintendo (4 pílulas coloridas oficiais)
  if (key === 'snes') {
    return (
      <svg {...common}>
        <g transform="rotate(-24 12 12)">
          <rect
            x="4"
            y="5.5"
            width="7.5"
            height="4.8"
            rx="2.4"
            fill="#e4002b"
          />
          <rect
            x="12.5"
            y="5.5"
            width="7.5"
            height="4.8"
            rx="2.4"
            fill="#ffd100"
          />
          <rect
            x="4"
            y="13.2"
            width="7.5"
            height="4.8"
            rx="2.4"
            fill="#009f4d"
          />
          <rect
            x="12.5"
            y="13.2"
            width="7.5"
            height="4.8"
            rx="2.4"
            fill="#0066b3"
          />
        </g>
      </svg>
    )
  }

  // NES
  if (key === 'nes') {
    return (
      <svg {...common}>
        <rect x="2" y="6" width="20" height="12" rx="2.5" fill="#e2e8f0" />
        <rect
          x="3.4"
          y="7.4"
          width="17.2"
          height="9.2"
          rx="1.4"
          fill="#1e293b"
        />
        <path
          d="M6.4 9.5H8V11.1H9.6V12.7H8V14.3H6.4V12.7H4.8V11.1H6.4V9.5Z"
          fill="#e2e8f0"
        />
        <circle cx="15" cy="12.8" r="1.5" fill="#e60012" />
        <circle cx="18.3" cy="11.2" r="1.5" fill="#e60012" />
      </svg>
    )
  }

  // Game Boy Advance
  if (key === 'gba') {
    return (
      <svg {...common}>
        <path
          d="M4.5 6.5H19.5C21.2 6.5 22.4 8.3 22.2 10.5L21.6 15.2C21.4 17 20 18.2 18.2 18.2H5.8C4 18.2 2.6 17 2.4 15.2L1.8 10.5C1.6 8.3 2.8 6.5 4.5 6.5Z"
          fill="#7c3aed"
        />
        <rect x="7.4" y="8.4" width="9.2" height="6.8" rx="1" fill="#14181e" />
        <circle cx="19" cy="11.6" r="1.1" fill="#e2e8f0" />
        <circle cx="5" cy="11.8" r="1.3" fill="#e2e8f0" />
      </svg>
    )
  }

  // Game Boy / Game Boy Color
  if (key === 'gb' || key === 'gbc') {
    const isColor = key === 'gbc'
    return (
      <svg {...common}>
        <rect
          x="5"
          y="2"
          width="14"
          height="20"
          rx="2.6"
          fill={isColor ? '#8b5cf6' : '#cbd5e1'}
        />
        <rect
          x="7.2"
          y="4.2"
          width="9.6"
          height="7.6"
          rx="1"
          fill={isColor ? '#14181e' : '#65a30d'}
        />
        <path
          d="M8.5 14.5H9.8V15.8H11.1V17.1H9.8V18.4H8.5V17.1H7.2V15.8H8.5V14.5Z"
          fill="#1e293b"
        />
        <circle cx="15.8" cy="15.5" r="1.15" fill="#e4002b" />
        <circle
          cx="13.7"
          cy="17.2"
          r="1.15"
          fill={isColor ? '#ffd100' : '#be123c'}
        />
      </svg>
    )
  }

  // Virtual Boy
  if (key === 'vb') {
    return (
      <svg {...common}>
        <rect x="2.2" y="5" width="19.6" height="11" rx="3" fill="#dc2626" />
        <circle cx="8" cy="10.5" r="2.7" fill="#14181e" />
        <circle cx="16" cy="10.5" r="2.7" fill="#14181e" />
        <path
          d="M9 16L6 21M15 16L18 21"
          stroke="#94a3b8"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // Família PlayStation (PS1, PS2, PS3, PS4, PS5, PSP, Vita)
  if (
    key === 'ps1' ||
    key === 'ps2' ||
    key === 'ps3' ||
    key === 'ps4' ||
    key === 'ps5' ||
    key === 'psp' ||
    key === 'vita'
  ) {
    const pColor = key === 'ps1' ? '#e60012' : '#0070d1'
    const sLeftColor = key === 'ps1' ? '#00a3e0' : '#38bdf8'
    const sRightColor = key === 'ps1' ? '#ffd100' : '#38bdf8'
    return (
      <svg {...common}>
        {/* P vertical oficial */}
        <path
          d="M9.6 3.5V19.6L12.7 20.8V7.2C12.7 6.5 13.2 6.2 13.8 6.4C14.7 6.7 15.2 7.5 15.2 8.7V13.8C17.8 14.9 19.6 13.7 19.6 10.7C19.6 7.5 17.7 5.7 14.1 4.4L9.6 3.5Z"
          fill={pColor}
        />
        {/* Braço esquerdo do S */}
        <path
          d="M8.6 14.3L3.9 16C2.3 16.6 2 17.6 3.3 18.2C4.7 18.8 6.6 18.7 8.6 18V16.1L6.6 16.8C5.9 17 5.5 16.9 6.2 16.6L8.6 15.8V14.3Z"
          fill={sLeftColor}
        />
        {/* Braço direito do S */}
        <path
          d="M13.6 16.1L18.7 14.4C20.5 13.8 22.1 14.5 21.9 15.8C21.7 16.8 20.5 17.4 18.7 18L13.6 19.7V17.8L17.9 16.4C18.8 16.1 18.7 15.7 17.7 15.9L13.6 17.3V16.1Z"
          fill={sRightColor}
        />
      </svg>
    )
  }

  // Família Xbox (Xbox, Xbox 360, Xbox One, Xbox Series X|S)
  if (key === 'xbox' || key === 'x360' || key === 'xone' || key === 'xseries') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="10" fill="#107c10" />
        <path
          d="M6.6 5.9C8.9 7.2 10.7 9.1 12 10.9C13.3 9.1 15.1 7.2 17.4 5.9M5.2 16.8C6.7 13.7 8.9 11.4 12 10.2C15.1 11.4 17.3 13.7 18.8 16.8"
          fill="none"
          stroke="#e2ffe0"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // Dreamcast (espiral laranja)
  if (key === 'dc') {
    return (
      <svg {...common}>
        <path
          d="M12.4 12.6C11.4 13.2 10.1 12.6 10.2 11.3C10.3 9.5 12.4 8.5 14.1 9.1C16.6 10 17.6 13.1 16.3 15.5C14.6 18.7 10.2 19.8 7 17.8C3.2 15.5 2.4 10.1 5.1 6.4C8.1 2.2 14.4 1.6 18.6 5C21.2 7.1 22 10.6 21 13.9"
          fill="none"
          stroke="#ff6a00"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // SEGA Saturn (planeta com anel)
  if (key === 'saturn') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="6.2" fill="#0089cf" />
        <ellipse
          cx="12"
          cy="12"
          rx="10.4"
          ry="3.6"
          transform="rotate(-24 12 12)"
          fill="none"
          stroke="#7dd3fc"
          strokeWidth="2"
        />
      </svg>
    )
  }

  // SEGA 32X (emblema dourado/vermelho 32X)
  if (key === 's32x') {
    return (
      <svg {...common}>
        <rect
          x="2"
          y="4.5"
          width="20"
          height="15"
          rx="3"
          fill="#d4a017"
          fillOpacity="0.2"
          stroke="#eab308"
          strokeWidth="1.9"
        />
        <text
          x="12"
          y="15"
          textAnchor="middle"
          fill="#fde047"
          fontSize="8.8"
          fontWeight="800"
          fontFamily="sans-serif"
          letterSpacing="-0.5"
        >
          32X
        </text>
      </svg>
    )
  }

  // SEGA Genesis / Mega Drive / Master System (cartucho 16-bit)
  if (key === 'genesis' || key === 'sms') {
    const stroke = key === 'sms' ? '#ef4444' : '#1f6fd1'
    const accent = key === 'sms' ? '#fca5a5' : '#60a5fa'
    return (
      <svg {...common}>
        <rect
          x="3"
          y="4"
          width="18"
          height="16"
          rx="2.6"
          fill={stroke}
          fillOpacity="0.22"
          stroke={stroke}
          strokeWidth="1.9"
        />
        <rect x="6.2" y="7.2" width="11.6" height="6" rx="1.2" fill={accent} />
        <path
          d="M6.5 16.5H17.5"
          stroke="#e2e8f0"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // SEGA Game Gear (portátil + 3 pontos RGB icônicos)
  if (key === 'gg') {
    return (
      <svg {...common}>
        <rect
          x="2.2"
          y="5.5"
          width="19.6"
          height="13"
          rx="4"
          fill="#3b82c4"
          fillOpacity="0.2"
          stroke="#3b82c4"
          strokeWidth="1.9"
        />
        <rect x="7" y="8.2" width="10" height="7.6" rx="1.2" fill="#1e293b" />
        <circle cx="9.5" cy="12" r="1.2" fill="#ef4444" />
        <circle cx="12" cy="12" r="1.2" fill="#22c55e" />
        <circle cx="14.5" cy="12" r="1.2" fill="#3b82f6" />
      </svg>
    )
  }

  // Amiga (Boing Ball quadriculada)
  if (key === 'amiga') {
    return (
      <svg {...common}>
        <circle
          cx="12"
          cy="12"
          r="8.5"
          fill="#f8fafc"
          stroke="#e5762b"
          strokeWidth="1.8"
        />
        <path
          d="M12 3.5A8.5 8.5 0 0 1 20.5 12H12V3.5ZM3.5 12H12V20.5A8.5 8.5 0 0 1 3.5 12Z"
          fill="#ef4444"
        />
      </svg>
    )
  }

  // Philips CD-i (disco óptico)
  if (key === 'cdi') {
    return (
      <svg {...common}>
        <circle
          cx="12"
          cy="12"
          r="8.6"
          fill="#2bb3a3"
          fillOpacity="0.2"
          stroke="#2bb3a3"
          strokeWidth="1.9"
        />
        <circle
          cx="12"
          cy="12"
          r="2.6"
          fill="none"
          stroke="#99f6e4"
          strokeWidth="1.8"
        />
      </svg>
    )
  }

  // TurboGrafx-16 / PC Engine (HuCard)
  if (key === 'pce') {
    return (
      <svg {...common}>
        <rect
          x="4.5"
          y="3"
          width="15"
          height="18"
          rx="2"
          fill="#c25bd6"
          fillOpacity="0.2"
          stroke="#c25bd6"
          strokeWidth="1.9"
        />
        <path
          d="M8 7.5H16M8 11H14M8 16.5H16"
          stroke="#f0abfc"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // Atari 2600 (Fuji)
  if (key === 'atari2600') {
    return (
      <svg {...common}>
        <rect x="10.9" y="3.5" width="2.2" height="17" rx="1" fill="#ef4444" />
        <path
          d="M8.7 3.8C8.7 11.4 7.4 16.5 3.2 19.6L4.7 20.8C9.2 17.4 10.4 11.7 10.4 3.8H8.7Z"
          fill="#ef4444"
        />
        <path
          d="M15.3 3.8C15.3 11.4 16.6 16.5 20.8 19.6L19.3 20.8C14.8 17.4 13.6 11.7 13.6 3.8H15.3Z"
          fill="#ef4444"
        />
      </svg>
    )
  }

  // Arcade (joystick + botões)
  if (key === 'arcade') {
    return (
      <svg {...common}>
        <circle cx="9.2" cy="6.2" r="3.4" fill="#f59e0b" />
        <rect x="8.2" y="9.2" width="2" height="6" fill="#cbd5e1" />
        <rect x="3" y="14.6" width="18" height="5.6" rx="2" fill="#475569" />
        <circle cx="15" cy="17.4" r="1.2" fill="#ef4444" />
        <circle cx="18.2" cy="17.4" r="1.2" fill="#38bdf8" />
      </svg>
    )
  }

  // PC (monitor + base)
  if (key === 'pc') {
    return (
      <svg {...common}>
        <rect
          x="2.5"
          y="4"
          width="19"
          height="12.5"
          rx="2"
          fill="#38bdf8"
          fillOpacity="0.18"
          stroke="#38bdf8"
          strokeWidth="1.9"
        />
        <path
          d="M9 19.8H15M12 16.5V19.8"
          stroke="#cbd5e1"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  // Mobile (smartphone)
  if (key === 'mobile') {
    return (
      <svg {...common}>
        <rect
          x="6.5"
          y="2.5"
          width="11"
          height="19"
          rx="2.2"
          fill="#a855f7"
          fillOpacity="0.2"
          stroke="#c084fc"
          strokeWidth="1.9"
        />
        <circle cx="12" cy="18.2" r="1" fill="#e9d5ff" />
      </svg>
    )
  }

  // Fallback (Amiga, CD-i, TurboGrafx-16, Outros ou plataforma nova futura)
  return (
    <svg {...common}>
      <rect
        x="2.2"
        y="6.2"
        width="19.6"
        height="11.6"
        rx="5.2"
        fill="#38bdf8"
        fillOpacity="0.22"
        stroke="#38bdf8"
        strokeWidth="1.8"
      />
      <path
        d="M7.5 9.5V14.5M5 12H10"
        stroke="#e2e8f0"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="15.5" cy="11" r="1.15" fill="#00ffff" />
      <circle cx="18" cy="13.2" r="1.15" fill="#00ffff" />
    </svg>
  )
}
