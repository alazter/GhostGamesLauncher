import { BrowserWindow, screen, session, type Rectangle } from 'electron'
import { logError, LogPrefix } from 'backend/logger'
import { handleProtocol } from 'backend/protocol'
import { trayMenuPage, trayMenuPreloadPath } from 'backend/constants/paths'
import {
  TRAY_MENU_CHANNELS as CHANNELS,
  type TrayCommand,
  type TrayFavourite
} from 'common/trayMenu'
import {
  getInstalledTrayGames,
  getTrayHome,
  toggleTrayFavourite,
  type AssignedStores
} from './trayMenuData'

const WIDTH = 360
const MARGIN = 8
/** Clicar no ícone com o menu aberto fecha primeiro por perda de foco. */
const REOPEN_GUARD_MS = 300

interface TrayMenuOptions {
  mainWindow: BrowserWindow
  commands: Record<TrayCommand, () => void>
}

let menuWindow: BrowserWindow | null = null
let closedAt = 0
/** Altura do último uso: evita criar a janela e redimensionar em seguida. */
let lastHeight = 480

/** Destrói a janelinha: com o menu fechado não sobra nenhum processo dela. */
export function closeTrayMenu() {
  const win = menuWindow
  menuWindow = null
  if (!win) return
  closedAt = Date.now()
  if (!win.isDestroyed()) win.destroy()
}

/** Encosta o menu na barra de tarefas, perto do ponto clicado. */
export function trayMenuBounds(
  point: { x: number; y: number },
  area: Rectangle,
  height: number
): Rectangle {
  const width = Math.min(WIDTH, area.width - MARGIN * 2)
  const fitted = Math.min(Math.ceil(height), area.height - MARGIN * 2)
  const clamp = (value: number, min: number, max: number) =>
    Math.round(Math.max(min, Math.min(value, max)))
  const onTop = point.y < area.y + area.height / 2
  return {
    x: clamp(
      point.x - width / 2,
      area.x + MARGIN,
      area.x + area.width - width - MARGIN
    ),
    y: Math.round(
      onTop ? area.y + MARGIN : area.y + area.height - fitted - MARGIN
    ),
    width,
    height: fitted
  }
}

// As lojas atribuídas ficam no localStorage da janela principal. Os nomes só
// são relidos quando a lista de lojas muda: ela tem vários MB por causa dos
// ícones.
let storeNames: { size: number; names: Record<string, string> } = {
  size: -1,
  names: {}
}

async function assignedStores(
  mainWindow: BrowserWindow
): Promise<AssignedStores> {
  if (mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) return {}
  const query = mainWindow.webContents.executeJavaScript(`(() => {
    const raw = localStorage.getItem('heroic_custom_stores') || '[]'
    const assigned = JSON.parse(
      localStorage.getItem('heroic_game_assignments') || '{}'
    )
    if (raw.length === ${storeNames.size}) return { assigned }
    const names = {}
    for (const store of JSON.parse(raw)) names[store.id] = String(store.name)
    return { assigned, names, size: raw.length }
  })()`) as Promise<{
    assigned: Record<string, string>
    names?: Record<string, string>
    size?: number
  }>
  const timeout = new Promise<undefined>((resolve) =>
    setTimeout(() => resolve(undefined), 1000)
  )
  const result = await Promise.race([query.catch(() => undefined), timeout])
  if (!result) return {}
  if (result.names) {
    storeNames = { size: result.size ?? -1, names: result.names }
  }
  return Object.fromEntries(
    Object.entries(result.assigned || {}).flatMap(([appName, id]) =>
      storeNames.names[id] ? [[appName, storeNames.names[id]]] : []
    )
  )
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

const parseGame = (value: unknown): TrayFavourite | undefined => {
  const game = value as Partial<TrayFavourite> | undefined
  const appName = text(game?.appName)
  const title = text(game?.title)
  if (!appName || !title) return
  return { appName, title, runner: game?.runner }
}

export async function openTrayMenu({ mainWindow, commands }: TrayMenuOptions) {
  if (menuWindow || Date.now() - closedAt < REOPEN_GUARD_MS) {
    closeTrayMenu()
    return
  }

  const point = screen.getCursorScreenPoint()
  const area = screen.getDisplayNearestPoint(point).workArea
  // Sessão só em memória: na sessão normal, medida, cada uso gravava Code Cache
  // e Session Storage no disco.
  const memorySession = session.fromPartition('ghost-tray-menu', {
    cache: false
  })
  const win = new BrowserWindow({
    ...trayMenuBounds(point, area, lastHeight),
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Ghost',
    backgroundColor: '#1f1f1f',
    webPreferences: {
      session: memorySession,
      preload: trayMenuPreloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  })
  menuWindow = win
  const close = () => {
    if (menuWindow === win) closeTrayMenu()
  }
  win.on('blur', close)
  win.on('closed', close)
  win.webContents.on('render-process-gone', close)
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  // Os dados são preparados enquanto o processo da página ainda está subindo.
  const loading = win.loadFile(trayMenuPage)
  const home = getTrayHome()
  home.catch(() => undefined)

  // Canais presos a esta janela: somem junto com ela.
  const { ipc } = win.webContents
  ipc.handle(CHANNELS.home, () => home)
  ipc.handle(CHANNELS.games, async () =>
    getInstalledTrayGames(await assignedStores(mainWindow))
  )
  ipc.handle(CHANNELS.favourite, (_event, value: unknown) => {
    const game = parseGame(value)
    return game ? toggleTrayFavourite(game) : undefined
  })
  ipc.on(CHANNELS.ready, (_event, height: unknown) => {
    if (win.isDestroyed() || typeof height !== 'number') return
    if (height !== lastHeight) {
      lastHeight = height
      win.setBounds(trayMenuBounds(point, area, height))
    }
    if (win.isVisible()) return
    win.show()
    win.focus()
  })
  ipc.on(CHANNELS.launch, (_event, value: unknown) => {
    const game = parseGame(value)
    if (!game) return
    close()
    const params = new URLSearchParams({ appName: game.appName })
    if (game.runner) params.set('runner', game.runner)
    void handleProtocol([`heroic://launch?${params.toString()}`])
  })
  ipc.on(CHANNELS.command, (_event, name: unknown) => {
    const command = Object.hasOwn(commands, text(name))
      ? commands[name as TrayCommand]
      : undefined
    if (!command) return
    close()
    command()
  })
  ipc.on(CHANNELS.close, close)

  try {
    await loading
  } catch (error) {
    // Fechar antes de terminar de abrir também interrompe o carregamento.
    if (menuWindow !== win) return
    logError(['Could not open the tray menu:', error], LogPrefix.Backend)
    close()
    throw error
  }
}
