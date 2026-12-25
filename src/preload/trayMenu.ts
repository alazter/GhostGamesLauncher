// eslint-disable-next-line no-restricted-imports -- Dedicated sandbox preload; these channels only exist in the tray menu window.
import { ipcRenderer } from 'electron'
import {
  formatPlaytime,
  MAX_TRAY_FAVOURITES,
  normalizeSearch,
  searchGames,
  TRAY_MENU_CHANNELS as CHANNELS,
  type TrayCommand,
  type TrayGame,
  type TrayMenuHome
} from '../common/trayMenu'

// A página não tem scripts: tudo roda aqui, isolado, sem expor nenhuma API.

const ROW_HEIGHT = 29
const SHORTCUTS: Array<[TrayCommand, string]> = [
  ['show', ''],
  ['about', ''],
  ['reload', 'Ctrl+R'],
  ['debug', 'Ctrl+Shift+I'],
  ['quit', 'Ctrl+Q']
]
const ICONS = {
  play: 'M6 3 20 12 6 21Z',
  star: 'm12 2.5 2.9 6.1 6.6.9-4.8 4.6 1.2 6.6L12 17.5l-5.9 3.2 1.2-6.6L2.5 9.5l6.6-.9Z',
  clear: 'M4 4 20 20M20 4 4 20'
}

type Row = { game: TrayGame } | { command: TrayCommand }

function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className = '', ...children: Array<Node | string>) {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.append(...children)
  return node
}

/** Brilho neon em camadas de traço, no formato do ícone (padrão NeonIcon). */
function icon(name: keyof typeof ICONS) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.classList.add('icon', name)
  for (const layer of ['glow glow1', 'glow glow2', 'glow glow3', 'shape']) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('class', layer)
    path.setAttribute('d', ICONS[name])
    svg.append(path)
  }
  return svg
}

function highlighted(title: string, query: string): Array<Node | string> {
  const name = normalizeSearch(title)
  const start = query ? name.indexOf(query) : -1
  if (start < 0 || name.length !== title.length) return [title]
  const end = start + query.length
  return [title.slice(0, start), element('b', '', title.slice(start, end)), title.slice(end)]
}

async function start() {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const input = document.getElementById('search') as HTMLInputElement
  const clear = document.getElementById('clear') as HTMLButtonElement
  const list = document.getElementById('list') as HTMLDivElement
  const content = document.getElementById('content') as HTMLDivElement
  const note = document.getElementById('note') as HTMLDivElement

  const home = (await ipcRenderer.invoke(CHANNELS.home)) as TrayMenuHome
  const { labels, language } = home
  let favourites = home.favourites
  let games: TrayGame[] | undefined = undefined
  let loading: Promise<void> | undefined
  let rows: Row[] = []
  let selected = -1
  let noteTimer = 0

  document.documentElement.lang = language.replace('_', '-')
  input.placeholder = labels.search
  input.setAttribute('aria-label', labels.search)
  clear.setAttribute('aria-label', labels.clear)
  clear.append(icon('clear'))

  const isFavourite = (game: TrayGame) => favourites.some(({ appName }) => appName === game.appName)

  const heading = (title: string) =>
    element('div', 'heading', element('span', '', title), element('span', '', labels.hours))

  const addRow = (row: Row, name: Array<Node | string>, detail = '') => {
    const index = rows.push(row) - 1
    const node = element('div', 'row', element('span', 'name', element('span', '', ...name)))
    node.id = `row${index}`
    node.dataset.index = String(index)
    node.setAttribute('role', 'option')
    if (detail) node.append(element('span', 'detail', detail))
    if ('game' in row) {
      const active = isFavourite(row.game)
      const star = element('button', active ? 'star on' : 'star', icon('star'))
      const label = active ? labels.removeFavourite : labels.addFavourite
      star.type = 'button'
      star.title = label
      star.setAttribute('aria-label', `${label}: ${row.game.title}`)
      star.setAttribute('aria-pressed', String(active))
      node.append(element('span', 'hours', formatPlaytime(row.game.minutes, language)), star, icon('play'))
    }
    return node
  }

  const select = (index: number) => {
    selected = index
    content.querySelectorAll<HTMLElement>('.row').forEach((node, position) => {
      const active = position === index
      node.classList.toggle('selected', active)
      node.setAttribute('aria-selected', String(active))
      // Nome cortado desliza na horizontal, em vez de terminar em "…".
      const label = node.querySelector<HTMLElement>('.name > span')
      if (!label?.parentElement) return
      label.getAnimations().forEach((animation) => animation.cancel())
      const excess = label.offsetWidth + 26 - label.parentElement.clientWidth
      if (!active || still || excess <= 0) return
      const end = `translateX(${-excess}px)`
      label.animate(
        [
          { transform: 'none' },
          { transform: 'none', offset: 0.2 },
          { transform: end, offset: 0.8 },
          { transform: end }
        ],
        {
          duration: 2200 + excess * 25,
          iterations: Infinity,
          direction: 'alternate'
        }
      )
    })
    if (index < 0) input.removeAttribute('aria-activedescendant')
    else input.setAttribute('aria-activedescendant', `row${index}`)
  }

  const showHome = () => {
    const recents = home.recents.filter((game) => !isFavourite(game)).slice(0, home.maxRecents)
    const nodes: Node[] = []
    if (recents.length) {
      nodes.push(heading(labels.recent))
      nodes.push(...recents.map((game) => addRow({ game }, [game.title])))
      nodes.push(element('hr'))
    }
    if (favourites.length) {
      nodes.push(heading(labels.favourites))
      nodes.push(...favourites.map((game) => addRow({ game }, [game.title])))
      nodes.push(element('hr'))
    }
    nodes.push(...SHORTCUTS.map(([command, shortcut]) => addRow({ command }, [labels[command]], shortcut)))
    content.replaceChildren(...nodes)
    select(-1)
    // A altura da janela é a do menu original e não muda durante a busca.
    ipcRenderer.send(CHANNELS.ready, list.offsetTop + content.offsetHeight)
  }

  // A lista completa só é pedida quando a pessoa começa a digitar: abrir o
  // menu para clicar num recente ou favorito não lê a biblioteca.
  const loadGames = async () => {
    games = (await ipcRenderer.invoke(CHANNELS.games)) as TrayGame[]
    if (normalizeSearch(input.value)) draw()
  }

  const showResults = (query: string) => {
    if (!games) {
      loading ??= loadGames()
      return
    }
    const found = searchGames(games, query)
    if (!found.length) {
      content.replaceChildren(element('div', 'message', labels.empty))
      select(-1)
      return
    }
    // Desconta o título da coluna e o espaço de baixo.
    const fit = Math.max(1, Math.floor((window.innerHeight - list.offsetTop - 33) / ROW_HEIGHT))
    const visible = found.slice(0, found.length > fit ? fit - 1 : fit)
    const nodes: Node[] = [
      heading(labels.results),
      ...visible.map((game) => addRow({ game }, highlighted(game.title, query), game.source))
    ]
    if (visible.length < found.length) {
      nodes.push(element('div', 'message', labels.more))
    }
    content.replaceChildren(...nodes)
    select(0)
  }

  const draw = () => {
    const query = normalizeSearch(input.value)
    clear.hidden = !input.value
    rows = []
    if (query) showResults(query)
    else showHome()
  }

  const reset = () => {
    input.value = ''
    note.hidden = true
    draw()
    input.focus()
  }

  const run = (index: number) => {
    const row = rows[index]
    if (!row) return
    if ('game' in row) ipcRenderer.send(CHANNELS.launch, row.game)
    else ipcRenderer.send(CHANNELS.command, row.command)
  }

  const toggleFavourite = async (index: number) => {
    const row = rows[index]
    if (!row || !('game' in row)) return
    input.focus()
    if (!isFavourite(row.game) && favourites.length >= MAX_TRAY_FAVOURITES) {
      note.textContent = labels.full
      note.hidden = false
      window.clearTimeout(noteTimer)
      noteTimer = window.setTimeout(() => (note.hidden = true), 3000)
      return
    }
    note.hidden = true
    const updated = (await ipcRenderer.invoke(CHANNELS.favourite, row.game)) as TrayGame[] | undefined
    if (updated) favourites = updated
    draw()
  }

  const rowIndex = (target: EventTarget | null) => {
    const node = (target as Element | null)?.closest<HTMLElement>('.row')
    return node ? Number(node.dataset.index) : -1
  }

  input.addEventListener('input', () => {
    note.hidden = true
    draw()
  })
  clear.addEventListener('click', reset)
  content.addEventListener('pointermove', (event) => {
    const index = rowIndex(event.target)
    if (index >= 0 && index !== selected) select(index)
  })
  content.addEventListener('pointerleave', () => select(normalizeSearch(input.value) && rows.length ? 0 : -1))
  content.addEventListener('click', (event) => {
    const index = rowIndex(event.target)
    if ((event.target as Element).closest('.star')) {
      void toggleFavourite(index)
    } else {
      run(index)
    }
  })
  document.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase()
    if (event.key === 'Escape') {
      if (input.value) reset()
      else ipcRenderer.send(CHANNELS.close)
    } else if (event.ctrlKey && !event.altKey && key === 'r') {
      ipcRenderer.send(CHANNELS.command, 'reload')
    } else if (event.ctrlKey && event.shiftKey && key === 'i') {
      ipcRenderer.send(CHANNELS.command, 'debug')
    } else if (event.ctrlKey && !event.altKey && key === 'q') {
      ipcRenderer.send(CHANNELS.command, 'quit')
    } else if (event.target !== input) {
      return
    } else if (event.key === 'ArrowDown' && rows.length) {
      select((selected + 1) % rows.length)
    } else if (event.key === 'ArrowUp' && rows.length) {
      select(selected <= 0 ? rows.length - 1 : selected - 1)
    } else if (event.key === 'Enter') {
      run(selected)
    } else {
      return
    }
    event.preventDefault()
  })

  draw()
  input.focus()
}

window.addEventListener('DOMContentLoaded', () => void start())
