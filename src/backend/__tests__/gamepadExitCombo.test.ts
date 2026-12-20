import { existsSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  formatGamepadExitCombo,
  isCompleteGamepadExitCombo,
  normalizeGamepadExitCombo,
  resolveEffectiveGamepadExitCombo
} from 'common/gamepadExitCombo'
import { ensureGamepadWatchHelper } from 'backend/gamepadExitWatcher'

describe('gamepadExitCombo', () => {
  it('normaliza, deduplica, ordena canonicamente e limita em até 3 botões', () => {
    expect(normalizeGamepadExitCombo(['Start', 'LB', 'RB', 'LB', 'A'])).toEqual(
      ['Start', 'LB', 'RB']
    )
    expect(normalizeGamepadExitCombo(['Y', 'Back'])).toEqual(['Back', 'Y'])
    expect(
      normalizeGamepadExitCombo(['Btn10', 'Btn2', 'InvalidButton', ''])
    ).toEqual(['Btn2', 'Btn10'])
  })

  it('valida combinações completas de 2 ou 3 botões e formata rótulos legíveis', () => {
    expect(isCompleteGamepadExitCombo([])).toBe(false)
    expect(isCompleteGamepadExitCombo(['Start'])).toBe(false)
    expect(isCompleteGamepadExitCombo(['Back', 'Start'])).toBe(true)
    expect(isCompleteGamepadExitCombo(['LB', 'RB', 'Start'])).toBe(true)
    expect(formatGamepadExitCombo(['RB', 'Start', 'LB'])).toBe(
      'Start / Menu + LB / L1 + RB / R1'
    )
  })

  it('resolve corretamente herança global, override por jogo e desativação por jogo', () => {
    const globalCombo = ['Back', 'Start']
    // Jogo nunca configurado: desativado por padrão.
    expect(resolveEffectiveGamepadExitCombo(undefined, globalCombo)).toEqual([])
    expect(
      resolveEffectiveGamepadExitCombo(
        { mode: 'inherit', buttons: ['L3', 'R3'] },
        globalCombo
      )
    ).toEqual(['Back', 'Start'])
    // Global desligado: jogos em "Global" não fecham; "Por jogo" continua.
    expect(
      resolveEffectiveGamepadExitCombo(
        { mode: 'inherit', buttons: [] },
        globalCombo,
        false
      )
    ).toEqual([])
    expect(
      resolveEffectiveGamepadExitCombo(
        { mode: 'custom', buttons: ['L3', 'R3'] },
        globalCombo,
        false
      )
    ).toEqual(['L3', 'R3'])
    expect(
      resolveEffectiveGamepadExitCombo(
        { mode: 'custom', buttons: ['RB', 'LB', 'Start'] },
        globalCombo
      )
    ).toEqual(['Start', 'LB', 'RB'])
    expect(
      resolveEffectiveGamepadExitCombo(
        { mode: 'disabled', buttons: ['L3', 'R3'] },
        globalCombo
      )
    ).toEqual([])
    expect(
      resolveEffectiveGamepadExitCombo(
        { mode: 'custom', buttons: ['Start'] },
        globalCombo
      )
    ).toEqual([])
  })

  it('compila o helper nativo C# de monitoramento de gamepad no Windows sem erros', async () => {
    if (process.platform !== 'win32') return
    const tempDir = mkdtempSync(join(tmpdir(), 'ghost-gamepad-watch-test-'))
    try {
      const exePath = await ensureGamepadWatchHelper(tempDir)
      expect(exePath).toBeTruthy()
      expect(existsSync(exePath!)).toBe(true)
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })
})
