export const MIN_GAMEPAD_EXIT_BUTTONS = 2
export const MAX_GAMEPAD_EXIT_BUTTONS = 3

/**
 * Ordem canônica dos botões para manter a exibição consistente (ex.: LB + RB + Start,
 * Select + Start, L3 + R3) independentemente da ordem em que foram pressionados.
 */
export const CANONICAL_GAMEPAD_EXIT_BUTTONS = [
  'Guide',
  'Back',
  'Start',
  'LB',
  'RB',
  'LT',
  'RT',
  'L3',
  'R3',
  'DPadUp',
  'DPadDown',
  'DPadLeft',
  'DPadRight',
  'A',
  'B',
  'X',
  'Y'
] as const

export type CanonicalGamepadExitButton =
  (typeof CANONICAL_GAMEPAD_EXIT_BUTTONS)[number]

export type GamepadExitComboMode = 'inherit' | 'custom' | 'disabled'

export interface GamepadExitShortcutConfig {
  mode: GamepadExitComboMode
  buttons: string[]
}

export interface GamepadExitCaptureState {
  buttons: string[]
  error?: string
}

const CANONICAL_ORDER = new Map<string, number>(
  CANONICAL_GAMEPAD_EXIT_BUTTONS.map((btn, idx) => [btn, idx])
)

const GAMEPAD_BUTTON_LABELS: Record<string, string> = {
  Guide: 'Guide / Home',
  Back: 'Select / View',
  Start: 'Start / Menu',
  LB: 'LB / L1',
  RB: 'RB / R1',
  LT: 'LT / L2',
  RT: 'RT / R2',
  L3: 'L3',
  R3: 'R3',
  DPadUp: 'D-Pad ↑',
  DPadDown: 'D-Pad ↓',
  DPadLeft: 'D-Pad ←',
  DPadRight: 'D-Pad →',
  A: 'A / ✕',
  B: 'B / ○',
  X: 'X / □',
  Y: 'Y / △'
}

/** Mapeamento do índice padrão W3C Gamepad API (`navigator.getGamepads`) para o ID canônico. */
export const STANDARD_GAMEPAD_INDEX_TO_BUTTON: Record<number, string> = {
  0: 'A',
  1: 'B',
  2: 'X',
  3: 'Y',
  4: 'LB',
  5: 'RB',
  6: 'LT',
  7: 'RT',
  8: 'Back',
  9: 'Start',
  10: 'L3',
  11: 'R3',
  12: 'DPadUp',
  13: 'DPadDown',
  14: 'DPadLeft',
  15: 'DPadRight',
  16: 'Guide'
}

export function isValidGamepadExitButton(id: string): boolean {
  if (CANONICAL_ORDER.has(id)) return true
  return /^Btn([1-9]|[12][0-9]|3[0-2])$/.test(id)
}

export function normalizeGamepadExitCombo(
  buttons: readonly string[] | undefined | null
): string[] {
  if (!Array.isArray(buttons) || buttons.length === 0) return []
  const unique: string[] = []
  for (const raw of buttons) {
    const id = typeof raw === 'string' ? raw.trim() : ''
    if (!id || !isValidGamepadExitButton(id) || unique.includes(id)) continue
    unique.push(id)
    if (unique.length >= MAX_GAMEPAD_EXIT_BUTTONS) break
  }
  return unique.sort((a, b) => {
    const ia = CANONICAL_ORDER.get(a)
    const ib = CANONICAL_ORDER.get(b)
    if (ia !== undefined && ib !== undefined) return ia - ib
    if (ia !== undefined) return -1
    if (ib !== undefined) return 1
    return a.localeCompare(b, 'en', { numeric: true })
  })
}

export function isCompleteGamepadExitCombo(
  buttons: readonly string[] | undefined | null
): boolean {
  const normalized = normalizeGamepadExitCombo(buttons)
  return (
    normalized.length >= MIN_GAMEPAD_EXIT_BUTTONS &&
    normalized.length <= MAX_GAMEPAD_EXIT_BUTTONS
  )
}

export function formatGamepadButtonLabel(button: string): string {
  if (GAMEPAD_BUTTON_LABELS[button]) return GAMEPAD_BUTTON_LABELS[button]
  const m = /^Btn(\d+)$/.exec(button)
  if (m) return `Botão ${m[1]}`
  return button
}

export function formatGamepadExitCombo(
  buttons: readonly string[] | undefined | null
): string {
  return normalizeGamepadExitCombo(buttons)
    .map(formatGamepadButtonLabel)
    .join(' + ')
}

/**
 * Resolve o atalho efetivo de encerramento via gamepad para um jogo:
 * - `disabled`: nunca fecha este jogo pelo gamepad (mesmo com global configurado);
 * - `custom`: usa a combinação própria deste jogo (2 ou 3 botões);
 * - `inherit` (ou indefinido): herda o atalho global (`globalGamepadExitCombo`).
 */
export function resolveEffectiveGamepadExitCombo(
  gameShortcut?: GamepadExitShortcutConfig | null,
  globalCombo?: readonly string[] | null
): string[] {
  if (gameShortcut?.mode === 'disabled') return []
  if (gameShortcut?.mode === 'custom') {
    const custom = normalizeGamepadExitCombo(gameShortcut.buttons)
    return custom.length >= MIN_GAMEPAD_EXIT_BUTTONS ? custom : []
  }
  const global = normalizeGamepadExitCombo(globalCombo)
  return global.length >= MIN_GAMEPAD_EXIT_BUTTONS ? global : []
}
