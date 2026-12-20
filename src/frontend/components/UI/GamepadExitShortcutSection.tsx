import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faCheck,
  faCircleDot,
  faGamepad,
  faTimes,
  faTrashAlt
} from '@fortawesome/free-solid-svg-icons'
import {
  formatGamepadButtonLabel,
  MAX_GAMEPAD_EXIT_BUTTONS,
  MIN_GAMEPAD_EXIT_BUTTONS,
  normalizeGamepadExitCombo,
  DEFAULT_GAMEPAD_EXIT_MODE,
  DEFAULT_PER_GAME_EXIT_COMBO,
  STANDARD_GAMEPAD_INDEX_TO_BUTTON,
  type GamepadExitComboMode,
  type GamepadExitShortcutConfig
} from 'common/gamepadExitCombo'
import useSetting from 'frontend/hooks/useSetting'
import { setGamepadNavigationPaused } from 'frontend/helpers/gamepad'

interface Props {
  /** 'game' = card dentro das Configurações do Jogo (permite configurar por jogo e global); 'global' = Configurações Globais. */
  scope: 'game' | 'global'
}

const DEFAULT_PER_GAME_COMBO = [...DEFAULT_PER_GAME_EXIT_COMBO]
// Jogo nunca configurado: Desativado; ao escolher "Por jogo" já vem Select + Start.
const DEFAULT_GAME_SHORTCUT: GamepadExitShortcutConfig = {
  mode: DEFAULT_GAMEPAD_EXIT_MODE,
  buttons: DEFAULT_PER_GAME_COMBO
}
const EMPTY_COMBO: string[] = []
const QUICK_PRESETS: Array<{ label: string; buttons: string[] }> = [
  { label: 'Select + Start', buttons: ['Back', 'Start'] },
  { label: 'L3 + R3', buttons: ['L3', 'R3'] },
  { label: 'LB + RB + Start', buttons: ['LB', 'RB', 'Start'] }
]

function readBrowserPressedButtons(): string[] {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return []
  const pads = navigator.getGamepads()
  let best: string[] = []
  for (const pad of pads) {
    if (!pad) continue
    const pressed: string[] = []
    pad.buttons.forEach((btn, idx) => {
      if (idx === 16) return
      if (btn?.pressed || (btn && btn.value > 0.5)) {
        const mapped = STANDARD_GAMEPAD_INDEX_TO_BUTTON[idx]
        if (mapped) pressed.push(mapped)
      }
    })
    if (pressed.length > best.length) best = pressed
  }
  return normalizeGamepadExitCombo(best)
}

export default function GamepadExitShortcutSection({ scope }: Props) {
  const [gameShortcut, setGameShortcut] = useSetting(
    'gamepadExitShortcut',
    DEFAULT_GAME_SHORTCUT
  )
  const [globalFromContext, setGlobalFromContext] = useSetting(
    'globalGamepadExitCombo',
    EMPTY_COMBO
  )

  const [globalEnabledFromContext, setGlobalEnabledFromContext] = useSetting(
    'globalGamepadExitEnabled',
    true
  )
  // Na tela do jogo o contexto é do jogo; lê o valor global do app.
  const [globalEnabledForGame, setGlobalEnabledForGame] = useState(true)
  const globalEnabled =
    scope === 'global'
      ? globalEnabledFromContext !== false
      : globalEnabledForGame

  const contextGlobalKey = useMemo(
    () => normalizeGamepadExitCombo(globalFromContext).join(','),
    [globalFromContext]
  )
  const [globalComboLocal, setGlobalComboLocal] = useState<string[]>(() =>
    contextGlobalKey ? contextGlobalKey.split(',') : []
  )

  useEffect(() => {
    if (scope === 'global') {
      const next = contextGlobalKey ? contextGlobalKey.split(',') : []
      setGlobalComboLocal((prev) =>
        prev.join(',') === contextGlobalKey ? prev : next
      )
      return
    }
    let mounted = true
    window.api
      .requestAppSettings()
      .then((settings) => {
        if (!mounted) return
        setGlobalEnabledForGame(settings?.globalGamepadExitEnabled !== false)
        const next = normalizeGamepadExitCombo(settings?.globalGamepadExitCombo)
        const nextKey = next.join(',')
        setGlobalComboLocal((prev) =>
          prev.join(',') === nextKey ? prev : next
        )
      })
      .catch(() => undefined)
    return () => {
      mounted = false
    }
  }, [scope, contextGlobalKey])

  // Jogo nunca configurado aparece como "Desativado" (padrão do Ghost).
  const mode: GamepadExitComboMode =
    scope === 'global'
      ? 'inherit'
      : gameShortcut?.mode || DEFAULT_GAMEPAD_EXIT_MODE

  const editingTarget: 'game' | 'global' =
    scope === 'global' || mode === 'inherit' ? 'global' : 'game'

  const activeButtons =
    editingTarget === 'global'
      ? globalComboLocal
      : normalizeGamepadExitCombo(gameShortcut?.buttons)

  const [recording, setRecording] = useState(false)
  const [liveButtons, setLiveButtons] = useState<string[]>([])
  const [justSaved, setJustSaved] = useState(false)

  const peakRef = useRef<string[]>([])
  const nativePressedRef = useRef<string[]>([])
  const browserPressedRef = useRef<string[]>([])
  const editingTargetRef = useRef(editingTarget)
  editingTargetRef.current = editingTarget

  const saveCombo = useCallback(
    (combo: string[], target: 'game' | 'global') => {
      const clean = normalizeGamepadExitCombo(combo)
      if (target === 'global') {
        const key = clean.join(',')
        setGlobalComboLocal((prev) => (prev.join(',') === key ? prev : clean))
        if (scope === 'global') {
          setGlobalFromContext(clean)
        } else {
          window.api.setSetting({
            appName: 'default',
            key: 'globalGamepadExitCombo',
            value: clean
          })
        }
      } else {
        setGameShortcut({
          mode: 'custom',
          buttons: clean
        })
      }
    },
    [scope, setGlobalFromContext, setGameShortcut]
  )

  const saveComboRef = useRef(saveCombo)
  saveComboRef.current = saveCombo

  const stopRecording = useCallback(() => {
    setRecording(false)
    setLiveButtons([])
    peakRef.current = []
    nativePressedRef.current = []
    browserPressedRef.current = []
    setGamepadNavigationPaused(false)
    void window.api.stopGamepadExitCapture?.().catch(() => undefined)
  }, [])

  // O efeito de captura depende APENAS de `recording` para nunca reiniciar o
  // helper nativo nem zerar a combinação capturada durante re-renders da tela.
  useEffect(() => {
    if (!recording) return

    peakRef.current = []
    nativePressedRef.current = []
    browserPressedRef.current = []
    setLiveButtons([])
    setGamepadNavigationPaused(true)

    let active = true
    let nativeSeen = false
    const processCombined = () => {
      if (!active) return
      // Quando o helper nativo do Windows está respondendo, prioriza a leitura
      // nativa exata (os mesmos botões que serão verificados com o jogo aberto).
      const current = nativeSeen
        ? nativePressedRef.current
        : browserPressedRef.current

      if (current.length > 0) {
        if (current.length >= peakRef.current.length) {
          peakRef.current = current
        }
        const shown =
          peakRef.current.length >= current.length ? peakRef.current : current
        setLiveButtons((prev) =>
          prev.join(',') === shown.join(',') ? prev : shown
        )
        return
      }

      if (peakRef.current.length >= MIN_GAMEPAD_EXIT_BUTTONS) {
        const finalCombo = [...peakRef.current]
        const target = editingTargetRef.current
        active = false
        peakRef.current = []
        nativePressedRef.current = []
        browserPressedRef.current = []
        setLiveButtons([])
        setRecording(false)
        setGamepadNavigationPaused(false)
        void window.api.stopGamepadExitCapture?.().catch(() => undefined)
        saveComboRef.current(finalCombo, target)
        setJustSaved(true)
        setTimeout(() => setJustSaved(false), 2200)
      } else if (peakRef.current.length > 0) {
        peakRef.current = []
        setLiveButtons([])
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        stopRecording()
      }
    }
    window.addEventListener('keydown', onKeyDown)

    const removeListener = window.api.handleGamepadExitCapture?.(
      (_event, state) => {
        const next = normalizeGamepadExitCombo(state?.buttons)
        if (next.length > 0) nativeSeen = true
        nativePressedRef.current = next
        processCombined()
      }
    )
    void window.api.startGamepadExitCapture?.().catch(() => undefined)

    let rafId = 0
    const pollBrowser = () => {
      if (!active) return
      if (!nativeSeen) {
        const next = readBrowserPressedButtons()
        if (next.join(',') !== browserPressedRef.current.join(',')) {
          browserPressedRef.current = next
          processCombined()
        }
      }
      rafId = window.requestAnimationFrame(pollBrowser)
    }
    rafId = window.requestAnimationFrame(pollBrowser)

    return () => {
      active = false
      window.removeEventListener('keydown', onKeyDown)
      if (rafId) window.cancelAnimationFrame(rafId)
      if (typeof removeListener === 'function') removeListener()
      setGamepadNavigationPaused(false)
      void window.api.stopGamepadExitCapture?.().catch(() => undefined)
    }
  }, [recording, stopRecording])

  const handleModeChange = (nextMode: GamepadExitComboMode) => {
    if (recording) stopRecording()
    const current = normalizeGamepadExitCombo(gameShortcut?.buttons)
    // "Por jogo" sem botões gravados já vem com Select + Start.
    const buttons =
      nextMode === 'custom' && current.length < MIN_GAMEPAD_EXIT_BUTTONS
        ? normalizeGamepadExitCombo(DEFAULT_PER_GAME_COMBO)
        : current
    setGameShortcut({ mode: nextMode, buttons })
  }

  const handleClear = () => {
    if (recording) stopRecording()
    saveCombo([], editingTarget)
  }

  const displayButtons = recording ? liveButtons : activeButtons

  const modeBtnStyle = (active: boolean): React.CSSProperties => ({
    padding: '5px 11px',
    borderRadius: '7px',
    border: active
      ? '1px solid rgba(0, 229, 255, 0.55)'
      : '1px solid rgba(255, 255, 255, 0.1)',
    background: active
      ? 'rgba(0, 229, 255, 0.16)'
      : 'rgba(255, 255, 255, 0.04)',
    color: active ? '#00f2fe' : '#cbd5e1',
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
    transition: 'all 0.15s ease'
  })

  return (
    <div
      style={{
        background: 'rgba(255, 255, 255, 0.025)',
        border: recording
          ? '1px solid rgba(0, 229, 255, 0.55)'
          : '1px solid rgba(255, 255, 255, 0.09)',
        borderRadius: '10px',
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        boxShadow: recording ? '0 0 18px rgba(0, 229, 255, 0.14)' : 'none',
        transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
        marginTop: scope === 'global' ? '10px' : 0,
        marginBottom: scope === 'global' ? '14px' : 0
      }}
    >
      {/* Cabeçalho */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span
            style={{
              width: 30,
              height: 30,
              borderRadius: '8px',
              background: 'rgba(0, 229, 255, 0.12)',
              border: '1px solid rgba(0, 229, 255, 0.25)',
              color: '#00e5ff',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}
          >
            <FontAwesomeIcon icon={faGamepad} style={{ fontSize: '14px' }} />
          </span>
          <div>
            <div
              style={{
                fontSize: '14px',
                fontWeight: 700,
                color: '#f1f5f9',
                lineHeight: 1.25
              }}
            >
              Atalho do Gamepad para Fechar Jogo
            </div>
            <div
              style={{
                fontSize: '12px',
                color: '#94a3b8',
                marginTop: '2px'
              }}
            >
              Segure {MIN_GAMEPAD_EXIT_BUTTONS} ou {MAX_GAMEPAD_EXIT_BUTTONS}{' '}
              botões juntos no controle para encerrar jogos sem menu de saída
              (ideal para Recomps).
            </div>
          </div>
        </div>

        {scope === 'global' && (
          <div style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap' }}>
            <button
              type="button"
              style={modeBtnStyle(globalEnabled)}
              onClick={() => setGlobalEnabledFromContext(true)}
              title="Jogos em Global fecham com este atalho"
            >
              Global ligado
            </button>
            <button
              type="button"
              style={modeBtnStyle(!globalEnabled)}
              onClick={() => {
                if (recording) stopRecording()
                setGlobalEnabledFromContext(false)
              }}
              title="Jogos em Global não fecham pelo controle (Por jogo continua valendo)"
            >
              Global desligado
            </button>
          </div>
        )}

        {scope === 'game' && (
          <div style={{ display: 'inline-flex', gap: '6px', flexWrap: 'wrap' }}>
            <button
              type="button"
              style={modeBtnStyle(mode === 'inherit')}
              onClick={() => handleModeChange('inherit')}
              title="Usa (e permite editar) o atalho global aplicado a todos os jogos"
            >
              Global
            </button>
            <button
              type="button"
              style={modeBtnStyle(mode === 'custom')}
              onClick={() => handleModeChange('custom')}
              title="Define um atalho exclusivo apenas para este jogo"
            >
              Por jogo
            </button>
            <button
              type="button"
              style={modeBtnStyle(mode === 'disabled')}
              onClick={() => handleModeChange('disabled')}
              title="Desativa o fechamento via gamepad apenas para este jogo"
            >
              Desativado
            </button>
          </div>
        )}
      </div>

      {!globalEnabled && editingTarget === 'global' && (
        <div
          style={{
            fontSize: '12.5px',
            color: '#fbbf24',
            padding: '8px 12px',
            borderRadius: '8px',
            background: 'rgba(251, 191, 36, 0.08)',
            border: '1px dashed rgba(251, 191, 36, 0.35)'
          }}
        >
          {scope === 'global'
            ? 'Atalho Global desligado: jogos em Global não fecham pelo controle. Jogos em Por jogo continuam funcionando.'
            : 'O atalho Global está desligado nas Configurações gerais, então este jogo não fecha pelo controle.'}
        </div>
      )}

      {/* Área da combinação */}
      {mode === 'disabled' ? (
        <div
          style={{
            fontSize: '12.5px',
            color: '#94a3b8',
            padding: '8px 12px',
            borderRadius: '8px',
            background: 'rgba(15, 23, 42, 0.45)',
            border: '1px dashed rgba(255, 255, 255, 0.1)'
          }}
        >
          Fechamento via gamepad desativado para este jogo.
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            padding: '10px 12px',
            borderRadius: '8px',
            background: recording
              ? 'rgba(0, 229, 255, 0.08)'
              : 'rgba(15, 23, 42, 0.5)',
            border: recording
              ? '1px dashed rgba(0, 229, 255, 0.6)'
              : '1px solid rgba(255, 255, 255, 0.08)'
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              flexWrap: 'wrap',
              minHeight: '28px',
              flex: 1
            }}
          >
            {scope === 'game' && (
              <span
                style={{
                  fontSize: '10.5px',
                  fontWeight: 700,
                  letterSpacing: '0.05em',
                  textTransform: 'uppercase',
                  padding: '2px 7px',
                  borderRadius: '5px',
                  background:
                    editingTarget === 'global'
                      ? 'rgba(56, 189, 248, 0.15)'
                      : 'rgba(168, 85, 247, 0.18)',
                  color: editingTarget === 'global' ? '#38bdf8' : '#c084fc',
                  border:
                    editingTarget === 'global'
                      ? '1px solid rgba(56, 189, 248, 0.35)'
                      : '1px solid rgba(168, 85, 247, 0.35)'
                }}
              >
                {editingTarget === 'global' ? 'Global' : 'Este jogo'}
              </span>
            )}

            {displayButtons.length > 0 ? (
              displayButtons.map((btn, idx) => (
                <React.Fragment key={btn}>
                  {idx > 0 && (
                    <span
                      style={{
                        color: '#64748b',
                        fontWeight: 700,
                        fontSize: '12px'
                      }}
                    >
                      +
                    </span>
                  )}
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: '4px 10px',
                      borderRadius: '6px',
                      background: recording
                        ? 'rgba(0, 229, 255, 0.2)'
                        : 'rgba(255, 255, 255, 0.08)',
                      border: recording
                        ? '1px solid rgba(0, 229, 255, 0.65)'
                        : '1px solid rgba(255, 255, 255, 0.18)',
                      color: '#f8fafc',
                      fontSize: '12px',
                      fontWeight: 700,
                      letterSpacing: '0.02em'
                    }}
                  >
                    {formatGamepadButtonLabel(btn)}
                  </span>
                </React.Fragment>
              ))
            ) : (
              <span style={{ fontSize: '12.5px', color: '#94a3b8' }}>
                {recording
                  ? 'Segure juntos 2 ou 3 botões no controle (ex.: Select + Start ou LB + RB + Start)…'
                  : 'Nenhum atalho configurado'}
              </span>
            )}

            {recording && displayButtons.length === 1 && (
              <span style={{ fontSize: '12px', color: '#38bdf8' }}>
                segure mais 1 ou 2 botões…
              </span>
            )}
            {recording && displayButtons.length >= MIN_GAMEPAD_EXIT_BUTTONS && (
              <span style={{ fontSize: '12px', color: '#4ade80' }}>
                {displayButtons.length < MAX_GAMEPAD_EXIT_BUTTONS
                  ? 'Solte para salvar ou adicione o 3º botão'
                  : 'Solte os botões para salvar'}
              </span>
            )}
            {justSaved && !recording && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#4ade80'
                }}
              >
                <FontAwesomeIcon icon={faCheck} /> Salvo
              </span>
            )}
          </div>

          <div
            style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
          >
            {recording ? (
              <button
                type="button"
                onClick={stopRecording}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 12px',
                  borderRadius: '7px',
                  border: '1px solid rgba(248, 113, 113, 0.45)',
                  background: 'rgba(239, 68, 68, 0.16)',
                  color: '#fca5a5',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                <FontAwesomeIcon icon={faTimes} />
                Cancelar
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setRecording(true)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 13px',
                  borderRadius: '7px',
                  border: '1px solid rgba(0, 229, 255, 0.45)',
                  background: 'rgba(0, 229, 255, 0.15)',
                  color: '#00f2fe',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                <FontAwesomeIcon icon={faCircleDot} />
                {activeButtons.length >= MIN_GAMEPAD_EXIT_BUTTONS
                  ? 'Alterar botões'
                  : 'Gravar combinação'}
              </button>
            )}

            {!recording && activeButtons.length > 0 && (
              <button
                type="button"
                onClick={handleClear}
                title="Remover combinação configurada"
                aria-label="Remover combinação configurada"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 30,
                  height: 30,
                  borderRadius: '7px',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  background: 'rgba(255, 255, 255, 0.04)',
                  color: '#94a3b8',
                  cursor: 'pointer'
                }}
              >
                <FontAwesomeIcon
                  icon={faTrashAlt}
                  style={{ fontSize: '12px' }}
                />
              </button>
            )}
          </div>
        </div>
      )}

      {mode !== 'disabled' && !recording && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            flexWrap: 'wrap'
          }}
        >
          <span style={{ fontSize: '11.5px', color: '#64748b' }}>
            Atalhos rápidos:
          </span>
          {QUICK_PRESETS.map((preset) => {
            const presetKey = normalizeGamepadExitCombo(preset.buttons).join(
              ','
            )
            const selected = activeButtons.join(',') === presetKey
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  saveCombo(preset.buttons, editingTarget)
                  setJustSaved(true)
                  setTimeout(() => setJustSaved(false), 1800)
                }}
                style={{
                  padding: '3px 9px',
                  borderRadius: '6px',
                  border: selected
                    ? '1px solid rgba(0, 229, 255, 0.5)'
                    : '1px solid rgba(255, 255, 255, 0.1)',
                  background: selected
                    ? 'rgba(0, 229, 255, 0.14)'
                    : 'rgba(255, 255, 255, 0.03)',
                  color: selected ? '#00f2fe' : '#94a3b8',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                {preset.label}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
