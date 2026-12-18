import { spawn, type ChildProcess } from 'child_process'
import { createHash } from 'crypto'
import { existsSync } from 'graceful-fs'
import { mkdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { isWindows } from './constants/environment'
import { toolsPath } from './constants/paths'
import { logError, logInfo, logWarning, LogPrefix } from './logger'
import {
  MIN_GAMEPAD_EXIT_BUTTONS,
  normalizeGamepadExitCombo
} from 'common/gamepadExitCombo'

/**
 * Código C# compatível com C# 5 (.NET Framework 4.x `csc.exe` nativo do Windows).
 * Lê controles em segundo plano sem exigir foco da janela usando:
 * - XInput oficial (`XInputGetState` em `xinput1_4.dll` / `xinput1_3.dll` / `xinput9_1_0.dll`),
 *   evitando o bit fantasma `0x0400` (`Guide`) sintetizado pelo Windows no desktop em `Select + Start`;
 * - WinMM (`joyGetPosEx`) como fallback para controles DirectInput quando nenhum XInput está pressionado.
 */
export const GAMEPAD_WATCHER_CS_SOURCE = `using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

namespace GhostGamepadWatch
{
    internal static class Program
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct XInputGamepad
        {
            public ushort wButtons;
            public byte bLeftTrigger;
            public byte bRightTrigger;
            public short sThumbLX;
            public short sThumbLY;
            public short sThumbRX;
            public short sThumbRY;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct XInputState
        {
            public uint dwPacketNumber;
            public XInputGamepad Gamepad;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JoyInfoEx
        {
            public uint dwSize;
            public uint dwFlags;
            public uint dwXpos;
            public uint dwYpos;
            public uint dwZpos;
            public uint dwRpos;
            public uint dwUpos;
            public uint dwVpos;
            public uint dwButtons;
            public uint dwButtonNumber;
            public uint dwPOV;
            public uint dwReserved1;
            public uint dwReserved2;
        }

        [DllImport("xinput1_4.dll", EntryPoint = "XInputGetState")]
        private static extern uint XInputGetState14(uint dwUserIndex, out XInputState pState);

        [DllImport("xinput1_3.dll", EntryPoint = "XInputGetState")]
        private static extern uint XInputGetState13(uint dwUserIndex, out XInputState pState);

        [DllImport("xinput9_1_0.dll", EntryPoint = "XInputGetState")]
        private static extern uint XInputGetState910(uint dwUserIndex, out XInputState pState);

        [DllImport("winmm.dll")]
        private static extern uint joyGetPosEx(uint uJoyID, ref JoyInfoEx pji);

        private static int xinputMode = 0; // 0=14, 1=13, 2=910, 3=unavailable

        private static bool TryGetXInputState(uint index, out XInputState state)
        {
            state = new XInputState();
            if (xinputMode == 0)
            {
                try { return XInputGetState14(index, out state) == 0; }
                catch (DllNotFoundException) { xinputMode = 1; }
                catch (EntryPointNotFoundException) { xinputMode = 1; }
            }
            if (xinputMode == 1)
            {
                try { return XInputGetState13(index, out state) == 0; }
                catch (DllNotFoundException) { xinputMode = 2; }
                catch (EntryPointNotFoundException) { xinputMode = 2; }
            }
            if (xinputMode == 2)
            {
                try { return XInputGetState910(index, out state) == 0; }
                catch { xinputMode = 3; }
            }
            return false;
        }

        private static List<string> ReadXInputButtons(XInputGamepad g)
        {
            List<string> list = new List<string>();
            ushort b = g.wButtons;
            if ((b & 0x0020) != 0) list.Add("Back");
            if ((b & 0x0010) != 0) list.Add("Start");
            if ((b & 0x0100) != 0) list.Add("LB");
            if ((b & 0x0200) != 0) list.Add("RB");
            if (g.bLeftTrigger >= 120) list.Add("LT");
            if (g.bRightTrigger >= 120) list.Add("RT");
            if ((b & 0x0040) != 0) list.Add("L3");
            if ((b & 0x0080) != 0) list.Add("R3");
            if ((b & 0x0001) != 0) list.Add("DPadUp");
            if ((b & 0x0002) != 0) list.Add("DPadDown");
            if ((b & 0x0004) != 0) list.Add("DPadLeft");
            if ((b & 0x0008) != 0) list.Add("DPadRight");
            if ((b & 0x1000) != 0) list.Add("A");
            if ((b & 0x2000) != 0) list.Add("B");
            if ((b & 0x4000) != 0) list.Add("X");
            if ((b & 0x8000) != 0) list.Add("Y");
            return list;
        }

        private static List<string> ReadWinMMButtons(JoyInfoEx info)
        {
            List<string> list = new List<string>();
            if (info.dwPOV != 0xFFFF && info.dwPOV < 36000)
            {
                if (info.dwPOV <= 4500 || info.dwPOV >= 31500) list.Add("DPadUp");
                if (info.dwPOV >= 4500 && info.dwPOV <= 13500) list.Add("DPadRight");
                if (info.dwPOV >= 13500 && info.dwPOV <= 22500) list.Add("DPadDown");
                if (info.dwPOV >= 22500 && info.dwPOV <= 31500) list.Add("DPadLeft");
            }
            for (int bit = 0; bit < 32; bit++)
            {
                if ((info.dwButtons & (1u << bit)) != 0)
                {
                    list.Add("Btn" + (bit + 1));
                }
            }
            return list;
        }

        private static List<List<string>> SnapshotAllControllers()
        {
            List<List<string>> result = new List<List<string>>();
            bool anyXInputPressed = false;
            bool anyXInputConnected = false;

            for (uint i = 0; i < 4; i++)
            {
                XInputState state;
                if (TryGetXInputState(i, out state))
                {
                    anyXInputConnected = true;
                    List<string> btns = ReadXInputButtons(state.Gamepad);
                    if (btns.Count > 0) anyXInputPressed = true;
                    result.Add(btns);
                }
            }

            if (!anyXInputPressed)
            {
                int limit = anyXInputConnected ? 8 : 16;
                for (uint j = 0; j < limit; j++)
                {
                    JoyInfoEx info = new JoyInfoEx();
                    info.dwSize = (uint)Marshal.SizeOf(typeof(JoyInfoEx));
                    info.dwFlags = 0x00000080 | 0x00000040; // JOY_RETURNBUTTONS | JOY_RETURNPOV
                    if (joyGetPosEx(j, ref info) == 0)
                    {
                        List<string> btns = ReadWinMMButtons(info);
                        if (btns.Count > 0) result.Add(btns);
                    }
                }
            }

            return result;
        }

        private static bool MatchesAll(List<string> pressed, string[] target)
        {
            for (int i = 0; i < target.Length; i++)
            {
                if (!pressed.Contains(target[i])) return false;
            }
            return true;
        }

        private static int Main(string[] args)
        {
            if (args.Length == 0) return 1;
            string mode = args[0].ToLowerInvariant();

            if (mode == "poll")
            {
                string lastLine = "";
                Stopwatch life = Stopwatch.StartNew();
                while (life.ElapsedMilliseconds < 120000)
                {
                    List<List<string>> pads = SnapshotAllControllers();
                    List<string> best = new List<string>();
                    for (int i = 0; i < pads.Count; i++)
                    {
                        if (pads[i].Count > best.Count) best = pads[i];
                    }
                    string line = "PRESSED:" + string.Join(",", best.ToArray());
                    if (line != lastLine)
                    {
                        lastLine = line;
                        Console.WriteLine(line);
                        Console.Out.Flush();
                    }
                    Thread.Sleep(35);
                }
                return 0;
            }

            if (mode == "watch" && args.Length >= 2)
            {
                string[] target = args[1].Split(new char[] { ',' }, StringSplitOptions.RemoveEmptyEntries);
                if (target.Length < 2) return 2;
                int holdMs = 120;
                if (args.Length >= 3)
                {
                    int parsed;
                    if (int.TryParse(args[2], out parsed) && parsed >= 40 && parsed <= 5000)
                    {
                        holdMs = parsed;
                    }
                }

                bool armed = false;
                Stopwatch held = new Stopwatch();
                Stopwatch diagRate = Stopwatch.StartNew();
                string lastDiag = "";

                while (true)
                {
                    List<List<string>> pads = SnapshotAllControllers();
                    bool comboHeld = false;
                    List<string> mostPressed = null;
                    for (int i = 0; i < pads.Count; i++)
                    {
                        if (mostPressed == null || pads[i].Count > mostPressed.Count)
                        {
                            mostPressed = pads[i];
                        }
                        if (MatchesAll(pads[i], target))
                        {
                            comboHeld = true;
                            break;
                        }
                    }

                    if (mostPressed != null && mostPressed.Count >= 2 && diagRate.ElapsedMilliseconds >= 1000)
                    {
                        string snap = string.Join("+", mostPressed.ToArray());
                        if (snap != lastDiag)
                        {
                            lastDiag = snap;
                            diagRate.Restart();
                            Console.WriteLine("DIAG:" + snap);
                            Console.Out.Flush();
                        }
                    }

                    if (!armed)
                    {
                        if (!comboHeld) armed = true;
                    }
                    else if (comboHeld)
                    {
                        if (!held.IsRunning) held.Restart();
                        if (held.ElapsedMilliseconds >= holdMs)
                        {
                            Console.WriteLine("TRIGGERED");
                            Console.Out.Flush();
                            return 0;
                        }
                    }
                    else if (held.IsRunning)
                    {
                        held.Reset();
                    }

                    Thread.Sleep(40);
                }
            }

            return 1;
        }
    }
}
`

const HELPER_HASH = createHash('sha256')
  .update(GAMEPAD_WATCHER_CS_SOURCE)
  .digest('hex')
  .slice(0, 10)

let ensureHelperPromise: Promise<string | null> | null = null

function findCscExecutable(): string | null {
  const windir = process.env.SystemRoot || 'C:\\Windows'
  const candidates = [
    join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe')
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

/**
 * Compila (uma única vez e reutiliza em cache) o executável nativo leve de leitura de gamepad
 * em `%APPDATA%\ghost\tools\ghost-gamepad-watch-<hash>.exe`.
 */
export async function ensureGamepadWatchHelper(
  toolsDir?: string
): Promise<string | null> {
  if (!isWindows) return null
  const dir = toolsDir || toolsPath
  const exePath = join(dir, `ghost-gamepad-watch-${HELPER_HASH}.exe`)
  if (existsSync(exePath)) return exePath

  const compile = async (): Promise<string | null> => {
    if (existsSync(exePath)) return exePath
    const csc = findCscExecutable()
    if (!csc) {
      logWarning(
        '[GamepadExit] Compilador csc.exe (.NET Framework) não encontrado; monitor nativo indisponível.',
        LogPrefix.Backend
      )
      return null
    }
    try {
      await mkdir(dir, { recursive: true })
      const csPath = join(dir, `ghost-gamepad-watch-${HELPER_HASH}.cs`)
      await writeFile(csPath, GAMEPAD_WATCHER_CS_SOURCE, 'utf8')
      const ok = await new Promise<boolean>((resolve) => {
        const proc = spawn(
          csc,
          [
            '/nologo',
            '/optimize+',
            '/target:exe',
            `/out:${exePath}`,
            csPath
          ],
          { windowsHide: true }
        )
        let stderr = ''
        proc.stderr?.on('data', (chunk: Buffer) => {
          stderr += chunk.toString()
        })
        proc.on('error', () => resolve(false))
        proc.on('close', (code) => {
          if (code !== 0) {
            logWarning(
              `[GamepadExit] Falha ao compilar helper nativo (código ${code}): ${stderr.trim()}`,
              LogPrefix.Backend
            )
          }
          resolve(code === 0 && existsSync(exePath))
        })
      })
      return ok ? exePath : null
    } catch (err) {
      logError(
        ['[GamepadExit] Erro ao preparar helper nativo de gamepad:', err],
        LogPrefix.Backend
      )
      return null
    }
  }

  if (toolsDir) return compile()
  ensureHelperPromise ??= compile().finally(() => {
    ensureHelperPromise = null
  })
  return ensureHelperPromise
}

export interface GamepadExitWatcherHandle {
  stop: () => void
}

/**
 * Inicia o monitor em segundo plano enquanto um jogo está aberto.
 * Ao detectar todos os botões da combinação segurados simultaneamente por `holdMs`,
 * invoca `onTrigger` uma única vez e encerra o monitor.
 */
export function startGamepadExitWatcher(
  rawButtons: readonly string[],
  onTrigger: () => void | Promise<void>,
  options: { holdMs?: number; gameLabel?: string } = {}
): GamepadExitWatcherHandle {
  const buttons = normalizeGamepadExitCombo(rawButtons)
  if (!isWindows || buttons.length < MIN_GAMEPAD_EXIT_BUTTONS) {
    return { stop: () => undefined }
  }

  let stopped = false
  let triggered = false
  let child: ChildProcess | null = null

  const stop = () => {
    stopped = true
    if (child && !child.killed) {
      try {
        child.kill()
      } catch {
        /* já encerrado */
      }
    }
    child = null
  }

  void ensureGamepadWatchHelper().then((exePath) => {
    if (stopped || !exePath) return
    const holdMs = options.holdMs ?? 120
    logInfo(
      `[GamepadExit] Monitor ativo para ${options.gameLabel || 'jogo'} (${buttons.join(' + ')}, segurar ${holdMs}ms)`,
      LogPrefix.Backend
    )
    const proc = spawn(exePath, ['watch', buttons.join(','), String(holdMs)], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    child = proc
    let buffer = ''
    proc.stdout?.on('data', (chunk: Buffer) => {
      if (stopped || triggered) return
      buffer += chunk.toString('utf8')
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const rawLine of lines) {
        const trimmed = rawLine.trim()
        if (trimmed.startsWith('DIAG:')) {
          logInfo(
            `[GamepadExit] Botões lidos em jogo (nativo): ${trimmed.slice(5)} (esperado: ${buttons.join('+')})`,
            LogPrefix.Backend
          )
        }
      }
      if (lines.some((line) => line.trim() === 'TRIGGERED')) {
        triggered = true
        stop()
        void Promise.resolve(onTrigger()).catch((err) => {
          logError(
            ['[GamepadExit] Erro ao encerrar jogo pelo atalho do gamepad:', err],
            LogPrefix.Backend
          )
        })
      }
    })
    proc.on('error', (err) => {
      logWarning(
        `[GamepadExit] Falha ao iniciar monitor nativo: ${err.message}`,
        LogPrefix.Backend
      )
    })
    proc.on('exit', () => {
      if (child === proc) child = null
    })
  })

  return { stop }
}

let activeCaptureChild: ChildProcess | null = null

export function stopGamepadExitCapture(): void {
  if (activeCaptureChild && !activeCaptureChild.killed) {
    try {
      activeCaptureChild.kill()
    } catch {
      /* já encerrado */
    }
  }
  activeCaptureChild = null
}

/**
 * Inicia a captura em tempo real dos botões pressionados no controle para a tela de configuração.
 * Emite os botões ativos a cada alteração via callback `onButtons`.
 */
export async function startGamepadExitCapture(
  onState: (state: { buttons: string[]; error?: string }) => void
): Promise<void> {
  stopGamepadExitCapture()
  if (!isWindows) {
    onState({ buttons: [] })
    return
  }
  const exePath = await ensureGamepadWatchHelper()
  if (!exePath) {
    onState({ buttons: [] })
    return
  }
  const proc = spawn(exePath, ['poll'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore']
  })
  activeCaptureChild = proc
  let buffer = ''
  proc.stdout?.on('data', (chunk: Buffer) => {
    if (activeCaptureChild !== proc) return
    buffer += chunk.toString('utf8')
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line.startsWith('PRESSED:')) continue
      const payload = line.slice('PRESSED:'.length)
      const pressed = payload
        ? normalizeGamepadExitCombo(payload.split(','))
        : []
      if (pressed.length >= 2) {
        logInfo(
          `[GamepadExit] Captura nativa leu: ${pressed.join(' + ')}`,
          LogPrefix.Backend
        )
      }
      onState({ buttons: pressed })
    }
  })
  proc.on('exit', () => {
    if (activeCaptureChild === proc) activeCaptureChild = null
  })
}

let activeRendererExitTrigger: (() => void | Promise<void>) | null = null

export function registerActiveGamepadExitTrigger(
  trigger: (() => void | Promise<void>) | null
): void {
  activeRendererExitTrigger = trigger
}

export async function triggerActiveGamepadExitFromRenderer(): Promise<void> {
  const trigger = activeRendererExitTrigger
  if (!trigger) return
  activeRendererExitTrigger = null
  await Promise.resolve(trigger())
}
