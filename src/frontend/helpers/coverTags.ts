import { create } from 'zustand'
import { configStore } from './electronStores'

// Tag personalizada na capa do jogo: faixa de canto no estilo de NOVO e UPDATE.
export type CoverTagCorner =
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'

export interface CoverTag {
  text: string
  color: string
  corner: CoverTagCorner
}

export const COVER_TAG_MAX_LENGTH = 10

export const COVER_TAG_CORNERS: CoverTagCorner[] = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right'
]

// Paleta neon: cada cor vira um degradê na faixa.
export const COVER_TAG_COLORS: { id: string; label: string }[] = [
  { id: '#00e5ff', label: 'Ciano' },
  { id: '#ff2bd6', label: 'Magenta' },
  { id: '#39ff14', label: 'Verde' },
  { id: '#ffb300', label: 'Âmbar' },
  { id: '#ff3b3b', label: 'Vermelho' },
  { id: '#9d4dff', label: 'Roxo' },
  { id: '#ffffff', label: 'Branco' }
]

const STORE_KEY = 'coverTags'

type CoverTagMap = Record<string, CoverTag>

const isCorner = (value: unknown): value is CoverTagCorner =>
  COVER_TAG_CORNERS.includes(value as CoverTagCorner)

const isHexColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

// Limpa e valida uma tag; devolve undefined quando não há o que mostrar.
export const normalizeCoverTag = (tag: unknown): CoverTag | undefined => {
  if (!tag || typeof tag !== 'object') return undefined
  const raw = tag as Partial<CoverTag>
  const text = String(raw.text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, COVER_TAG_MAX_LENGTH)
  if (!text) return undefined
  return {
    text,
    color: isHexColor(raw.color) ? raw.color : COVER_TAG_COLORS[0].id,
    corner: isCorner(raw.corner) ? raw.corner : 'top-left'
  }
}

const loadTags = (): CoverTagMap => {
  try {
    const stored = (configStore as any).get(STORE_KEY, {}) as unknown
    if (!stored || typeof stored !== 'object') return {}
    const tags: CoverTagMap = {}
    for (const [appName, value] of Object.entries(stored)) {
      const tag = normalizeCoverTag(value)
      if (tag) tags[appName] = tag
    }
    return tags
  } catch {
    return {}
  }
}

interface CoverTagsState {
  tags: CoverTagMap
  setTag: (appName: string, tag: CoverTag | undefined) => void
}

export const useCoverTagsStore = create<CoverTagsState>((set, get) => ({
  tags: loadTags(),
  setTag: (appName, tag) => {
    if (!appName) return
    const next = { ...get().tags }
    const clean = normalizeCoverTag(tag)
    if (clean) next[appName] = clean
    else delete next[appName]
    set({ tags: next })
    try {
      ;(configStore as any).set(STORE_KEY, next)
    } catch (err) {
      console.error('Não foi possível salvar a tag da capa:', err)
    }
  }
}))

export const useCoverTag = (appName: string): CoverTag | undefined =>
  useCoverTagsStore((state) => state.tags[appName])

// Se o canto escolhido já tem uma faixa (NOVO, UPDATE), a tag vai para uma
// segunda faixa paralela, mais para dentro, sem cobrir a existente.
export const isCoverTagStacked = (
  corner: CoverTagCorner,
  occupied: Partial<Record<CoverTagCorner, boolean>>
): boolean => Boolean(occupied[corner])

// Degradê da faixa a partir da cor escolhida, e cor do texto legível sobre ela.
export const coverTagColors = (color: string) => {
  const hex = isHexColor(color) ? color : COVER_TAG_COLORS[0].id
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  const shade = (v: number) =>
    Math.round(v * 0.55)
      .toString(16)
      .padStart(2, '0')
  const dark = `#${shade(r)}${shade(g)}${shade(b)}`
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return {
    background: `linear-gradient(135deg, ${hex}, ${dark})`,
    glow: `rgba(${r}, ${g}, ${b}, 0.7)`,
    text: luminance > 0.75 ? '#0b0f17' : '#ffffff'
  }
}
