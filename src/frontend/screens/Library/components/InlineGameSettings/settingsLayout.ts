/**
 * Layout global das Configurações do jogo (abas, ordem, visibilidade e
 * largura de cada seção). Fica salvo no localStorage e vale para todos os
 * jogos do Ghost.
 */

export type SectionWidth = 'half' | 'full'

export interface SectionDef {
  id: string
  name: string
  defaultWidth: SectionWidth
}

export interface LayoutSection {
  id: string
  visible: boolean
  width: SectionWidth
}

export interface LayoutTab {
  id: string
  name: string
  sections: LayoutSection[]
}

export interface SettingsLayout {
  version: 2
  tabs: LayoutTab[]
}

export const LAYOUT_STORAGE_KEY = 'heroic_inline_settings_layout_v4'
// Layouts anteriores: só a visibilidade é aproveitada, a ordem volta ao padrão novo
const PREVIOUS_LAYOUT_KEYS = [
  'heroic_inline_settings_layout_v3',
  'heroic_inline_settings_layout_v2'
]
const LEGACY_ACTIONS_KEY = 'heroic_inline_settings_actions'

/** Todas as seções que podem aparecer nas Configurações do jogo. */
export const SECTION_DEFS: SectionDef[] = [
  { id: 'rename', name: 'Nome do jogo', defaultWidth: 'half' },
  { id: 'size', name: 'Tamanho em disco', defaultWidth: 'half' },
  { id: 'version', name: 'Versão', defaultWidth: 'half' },
  { id: 'recomp-info', name: 'Plataforma e Recomp', defaultWidth: 'half' },
  { id: 'move-install', name: 'Mover Jogo de HD', defaultWidth: 'half' },
  { id: 'delete-game', name: 'Deletar do Computador', defaultWidth: 'half' },
  { id: 'uninstall', name: 'Remover da Biblioteca', defaultWidth: 'half' },
  { id: 'browse', name: 'Navegar pelos arquivos', defaultWidth: 'half' },
  { id: 'edit-cover', name: 'Editar capa do jogo', defaultWidth: 'half' },
  { id: 'cover-tag', name: 'Tag na capa', defaultWidth: 'half' },
  { id: 'categories', name: 'Categorias', defaultWidth: 'half' },
  { id: 'saves', name: 'GhostShield Saves', defaultWidth: 'half' },
  { id: 'store-origin', name: 'Origem do jogo', defaultWidth: 'half' },
  { id: 'logs', name: 'Logs detalhados', defaultWidth: 'half' },
  { id: 'shortcut', name: 'Adicionar atalho', defaultWidth: 'half' },
  { id: 'steam', name: 'Adicionar ao Steam', defaultWidth: 'half' },
  { id: 'alt-exe', name: 'Executável alternativo', defaultWidth: 'full' },
  {
    id: 'sideload-exe',
    name: 'Selecionar executável (sideload)',
    defaultWidth: 'full'
  },
  {
    id: 'gamepad-exit',
    name: 'Atalho do Gamepad para Fechar Jogo',
    defaultWidth: 'full'
  },
  { id: 'launcher-args', name: 'Argumentos do jogo', defaultWidth: 'full' },
  { id: 'scripts', name: 'Scripts e Softwares', defaultWidth: 'full' },
  { id: 'env-vars', name: 'Variáveis de ambiente', defaultWidth: 'full' }
]

export const SECTION_BY_ID: Record<string, SectionDef> = Object.fromEntries(
  SECTION_DEFS.map((s) => [s.id, s])
)

// Ordem em grade de 2 colunas preenchida por coluna (1..N/2 na esquerda, restante na direita):
// Ex.: 8 itens -> esquerda 1,2,3,4 | direita 5,6,7,8
const GENERAL_IDS = [
  'rename',
  'edit-cover',
  'cover-tag',
  'move-install',
  'uninstall',
  'delete-game',
  'size',
  'version',
  'recomp-info',
  'browse',
  'categories',
  'saves',
  'store-origin',
  'alt-exe',
  'sideload-exe',
  'gamepad-exit'
]

const ADVANCED_IDS = [
  'logs',
  'shortcut',
  'steam',
  'launcher-args',
  'scripts',
  'env-vars'
]

function makeSection(id: string, visible = true): LayoutSection {
  return {
    id,
    visible,
    width: SECTION_BY_ID[id]?.defaultWidth || 'half'
  }
}

export function createDefaultLayout(hiddenIds: Set<string> = new Set()) {
  const layout: SettingsLayout = {
    version: 2,
    tabs: [
      {
        id: 'geral',
        name: 'Geral',
        sections: GENERAL_IDS.map((id) => makeSection(id, !hiddenIds.has(id)))
      },
      {
        id: 'avancado',
        name: 'Avançado',
        sections: ADVANCED_IDS.map((id) => makeSection(id, !hiddenIds.has(id)))
      }
    ]
  }
  return layout
}

/**
 * Garante que o layout é válido: remove seções desconhecidas ou repetidas,
 * acrescenta seções novas (que surgirem em versões futuras) na primeira aba
 * e mantém ao menos uma aba.
 */
export function normalizeLayout(raw: unknown): SettingsLayout {
  const input = raw as Partial<SettingsLayout> | null
  if (!input || !Array.isArray(input.tabs) || input.tabs.length === 0) {
    return createDefaultLayout()
  }
  const seen = new Set<string>()
  const tabIds = new Set<string>()
  const tabs: LayoutTab[] = []
  for (const t of input.tabs) {
    if (!t || typeof t !== 'object') continue
    let id = String(t.id || '').trim() || `aba-${tabs.length + 1}`
    while (tabIds.has(id)) id = `${id}-2`
    tabIds.add(id)
    const sections: LayoutSection[] = []
    for (const s of Array.isArray(t.sections) ? t.sections : []) {
      if (!s || !SECTION_BY_ID[s.id] || seen.has(s.id)) continue
      seen.add(s.id)
      sections.push({
        id: s.id,
        visible: s.visible !== false,
        width: s.width === 'full' ? 'full' : 'half'
      })
    }
    tabs.push({
      id,
      name: String(t.name || '').trim() || 'Nova aba',
      sections
    })
  }
  if (tabs.length === 0) return createDefaultLayout()
  for (const def of SECTION_DEFS) {
    if (seen.has(def.id)) continue
    if (def.id === 'recomp-info') {
      const targetTab =
        tabs.find((tab) => tab.sections.some((s) => s.id === 'version')) ||
        tabs[0]
      const versionIdx = targetTab.sections.findIndex((s) => s.id === 'version')
      if (versionIdx !== -1) {
        targetTab.sections.splice(versionIdx + 1, 0, makeSection(def.id))
      } else {
        targetTab.sections.push(makeSection(def.id))
      }
      continue
    }
    // Tag na capa: entra logo depois de "Editar capa do jogo".
    if (def.id === 'cover-tag') {
      const targetTab =
        tabs.find((tab) => tab.sections.some((s) => s.id === 'edit-cover')) ||
        tabs[0]
      const coverIdx = targetTab.sections.findIndex(
        (s) => s.id === 'edit-cover'
      )
      if (coverIdx !== -1) {
        targetTab.sections.splice(coverIdx + 1, 0, makeSection(def.id))
      } else {
        targetTab.sections.push(makeSection(def.id))
      }
      continue
    }
    // Atalho do Gamepad para fechar jogo: entra logo depois de "Selecionar executável (sideload)".
    if (def.id === 'gamepad-exit') {
      const targetTab =
        tabs.find((tab) => tab.sections.some((s) => s.id === 'sideload-exe')) ||
        tabs[0]
      const exeIdx = targetTab.sections.findIndex(
        (s) => s.id === 'sideload-exe'
      )
      if (exeIdx !== -1) {
        targetTab.sections.splice(exeIdx + 1, 0, makeSection(def.id))
      } else {
        targetTab.sections.push(makeSection(def.id))
      }
      continue
    }
    // Origem do jogo: entra no fim do bloco de meia largura onde está
    // "GhostShield Saves" (ocupa o espaço vazio no fim da coluna direita).
    if (def.id === 'store-origin') {
      const targetTab =
        tabs.find((tab) => tab.sections.some((s) => s.id === 'saves')) ||
        tabs[0]
      const savesIdx = targetTab.sections.findIndex((s) => s.id === 'saves')
      if (savesIdx !== -1) {
        let insertAt = savesIdx + 1
        while (
          insertAt < targetTab.sections.length &&
          targetTab.sections[insertAt].width !== 'full'
        ) {
          insertAt++
        }
        targetTab.sections.splice(insertAt, 0, makeSection(def.id))
      } else {
        targetTab.sections.push(makeSection(def.id))
      }
      continue
    }
    tabs[0].sections.push(makeSection(def.id))
  }
  return { version: 2, tabs }
}

export function loadLayout(): SettingsLayout {
  try {
    const saved = localStorage.getItem(LAYOUT_STORAGE_KEY)
    if (saved) return normalizeLayout(JSON.parse(saved))
  } catch (err) {
    console.error('Error parsing inline settings layout:', err)
  }
  // Migra a visibilidade escolhida no organizador antigo (só ações).
  const hidden = new Set<string>()
  try {
    const previous = PREVIOUS_LAYOUT_KEYS.map((key) =>
      localStorage.getItem(key)
    ).find(Boolean)
    if (previous) {
      for (const tab of normalizeLayout(JSON.parse(previous)).tabs) {
        for (const sec of tab.sections) if (!sec.visible) hidden.add(sec.id)
      }
      return createDefaultLayout(hidden)
    }
  } catch {
    /* ignora layout anterior inválido */
  }
  try {
    const legacy = localStorage.getItem(LEGACY_ACTIONS_KEY)
    if (legacy) {
      const parsed = JSON.parse(legacy) as { id: string; isVisible: boolean }[]
      for (const a of parsed) {
        if (a && a.isVisible === false) {
          hidden.add(a.id === 'edit' ? 'edit-cover' : a.id)
        }
      }
    }
  } catch {
    /* ignora layout antigo inválido */
  }
  return createDefaultLayout(hidden)
}

export function saveLayout(layout: SettingsLayout) {
  try {
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout))
  } catch (err) {
    console.error('Error saving inline settings layout:', err)
  }
}

export function newTabId() {
  return `aba-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/**
 * Distribui blocos consecutivos de seções de meia largura ('half') por coluna
 * (cima para baixo na esquerda, depois cima para baixo na direita):
 * Ex.: [1, 2, 3, 4, 5, 6, 7, 8] ->
 *   1  5
 *   2  6
 *   3  7
 *   4  8
 * Seções de largura total ('full') ocupam a linha inteira ('1 / -1') e fecham o bloco anterior.
 */
export function distributeSectionsColumnMajor<
  T extends { width: SectionWidth }
>(items: T[]): Array<T & { gridColumn: '1' | '2' | '1 / -1' }> {
  const result: Array<T & { gridColumn: '1' | '2' | '1 / -1' }> = []
  let run: T[] = []

  const flushRun = () => {
    if (run.length === 0) return
    const leftCount = Math.ceil(run.length / 2)
    const left = run.slice(0, leftCount)
    const right = run.slice(leftCount)
    for (let i = 0; i < leftCount; i++) {
      result.push({ ...left[i], gridColumn: '1' })
      if (i < right.length) {
        result.push({ ...right[i], gridColumn: '2' })
      }
    }
    run = []
  }

  for (const item of items) {
    if (item.width === 'full') {
      flushRun()
      result.push({ ...item, gridColumn: '1 / -1' })
    } else {
      run.push(item)
    }
  }
  flushRun()
  return result
}
