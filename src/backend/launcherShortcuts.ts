import { app, shell } from 'electron'
import { existsSync, readdirSync } from 'graceful-fs'
import path from 'path'
import { gt } from 'semver'
import { isWindows } from './constants/environment'
import { ensurePermanentAppIcon } from './constants/paths'
import { logInfo, logWarning, LogPrefix } from './logger'

const GHOST_EXE = /^ghost[ .]games[ .]launcher.*\.exe$/i

/** Versão no nome do portátil, ex.: `Ghost.Games.Launcher-0.5.8-beta-Portable-x64.exe`. */
export function versionFromExecutable(exePath: string): string | undefined {
  return path.win32
    .basename(exePath)
    .match(
      /launcher-(\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)(?:\.\d+)?)?)-portable/i
    )?.[1]
}

/** `candidate` é um portátil do Ghost mais novo que `current`? */
export function isNewerExecutable(candidate: string, current: string): boolean {
  const candidateVersion = versionFromExecutable(candidate)
  const currentVersion = versionFromExecutable(current)
  return Boolean(
    candidateVersion && currentVersion && gt(candidateVersion, currentVersion)
  )
}

/**
 * Executável para onde atalhos e início automático devem apontar. Abrir uma
 * cópia antiga não pode tomar o lugar da versão mais nova que já está no PC.
 */
export function preferNewestExecutable(currentExe: string): string {
  if (!isWindows) return currentExe
  try {
    const { target } = shell.readShortcutLink(
      path.join(app.getPath('desktop'), 'Ghost Games Launcher.lnk')
    )
    if (existsSync(target) && isNewerExecutable(target, currentExe)) {
      return target
    }
  } catch {
    // Sem atalho na área de trabalho: vale o executável atual.
  }
  return currentExe
}

/**
 * Na primeira notificação de cada execução o Electron regrava o atalho do menu
 * Iniciar com o executável em uso: a pasta temporária do portátil, que some ao
 * fechar, ou o electron.exe em desenvolvimento. Devolve o atalho ao portátil.
 */
export function repairStartMenuShortcut(currentExe: string): void {
  if (!isWindows) return
  try {
    let target = preferNewestExecutable(currentExe)
    if (!versionFromExecutable(target)) {
      target = shell.readShortcutLink(
        path.join(app.getPath('desktop'), 'Ghost Games Launcher.lnk')
      ).target
    }
    if (!versionFromExecutable(target) || !existsSync(target)) return

    const shortcut = path.join(
      app.getPath('appData'),
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
      'Ghost Games Launcher.lnk'
    )
    if (
      !existsSync(shortcut) ||
      shell.readShortcutLink(shortcut).target.toLowerCase() ===
        target.toLowerCase()
    ) {
      return
    }
    // 'update' preserva o identificador de notificações gravado pelo Electron
    shell.writeShortcutLink(shortcut, 'update', {
      target,
      cwd: path.dirname(target),
      icon: ensurePermanentAppIcon(),
      iconIndex: 0
    })
    logInfo(`Start Menu shortcut repaired: "${target}"`, LogPrefix.Backend)
  } catch (error) {
    logWarning(
      ['Could not repair the Start Menu shortcut', error],
      LogPrefix.Backend
    )
  }
}

/**
 * Cada versão portátil é um arquivo novo, então o ícone fixado na barra de
 * tarefas ficava preso à versão (ou à pasta de build) em que foi fixado.
 */
export function updateTaskbarPins(targetExe: string, icon: string): void {
  if (!isWindows) return
  const pinsDir = path.join(
    app.getPath('appData'),
    'Microsoft',
    'Internet Explorer',
    'Quick Launch',
    'User Pinned',
    'TaskBar'
  )
  if (!existsSync(pinsDir)) return

  for (const file of readdirSync(pinsDir)) {
    if (!file.toLowerCase().endsWith('.lnk')) continue
    const pin = path.join(pinsDir, file)
    try {
      const { target } = shell.readShortcutLink(pin)
      if (
        !GHOST_EXE.test(path.win32.basename(target)) ||
        target.toLowerCase() === targetExe.toLowerCase() ||
        (existsSync(target) && isNewerExecutable(target, targetExe))
      ) {
        continue
      }
      const updated = shell.writeShortcutLink(pin, 'update', {
        target: targetExe,
        cwd: path.dirname(targetExe),
        icon,
        iconIndex: 0,
        appUserModelId: 'com.ghostgameslauncher.ghost'
      })
      if (updated) {
        logInfo(`Taskbar pin updated: "${targetExe}"`, LogPrefix.Backend)
      } else {
        logWarning(`Could not update taskbar pin: ${file}`, LogPrefix.Backend)
      }
    } catch {
      // Fixados que não são atalhos comuns (ex.: Explorador) não interessam.
    }
  }
}
