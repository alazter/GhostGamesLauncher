import React, { useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faArrowDown,
  faArrowLeft,
  faArrowRight,
  faArrowUp,
  faEye,
  faEyeSlash,
  faGripVertical,
  faPlus,
  faTrashAlt,
  faUndo
} from '@fortawesome/free-solid-svg-icons'
import {
  LayoutTab,
  SECTION_BY_ID,
  SettingsLayout,
  createDefaultLayout,
  newTabId
} from './settingsLayout'

interface Props {
  layout: SettingsLayout
  onChange: (layout: SettingsLayout) => void
}

type DragRef = { tabId: string; index: number } | null

const iconBtn: React.CSSProperties = {
  background: 'rgba(255, 255, 255, 0.05)',
  border: '1px solid rgba(255, 255, 255, 0.12)',
  borderRadius: '6px',
  color: 'rgba(255, 255, 255, 0.75)',
  width: '26px',
  height: '26px',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  fontSize: '11px',
  padding: 0,
  flexShrink: 0,
  outline: 'none'
}

const disabledBtn: React.CSSProperties = {
  opacity: 0.3,
  cursor: 'default'
}

function cloneTabs(layout: SettingsLayout): LayoutTab[] {
  return layout.tabs.map((t) => ({
    ...t,
    sections: t.sections.map((s) => ({ ...s }))
  }))
}

export default function SectionsOrganizer({ layout, onChange }: Props) {
  const [drag, setDrag] = useState<DragRef>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)

  const commit = (tabs: LayoutTab[]) => onChange({ version: 2, tabs })

  const moveSection = (
    from: { tabId: string; index: number },
    toTabId: string,
    toIndex: number
  ) => {
    const tabs = cloneTabs(layout)
    const src = tabs.find((t) => t.id === from.tabId)
    const dst = tabs.find((t) => t.id === toTabId)
    if (!src || !dst) return
    const [item] = src.sections.splice(from.index, 1)
    if (!item) return
    let index = toIndex
    if (src === dst && from.index < toIndex) index -= 1
    index = Math.max(0, Math.min(index, dst.sections.length))
    dst.sections.splice(index, 0, item)
    commit(tabs)
  }

  const updateSection = (
    tabId: string,
    index: number,
    patch: Partial<{ visible: boolean; width: 'half' | 'full' }>
  ) => {
    const tabs = cloneTabs(layout)
    const tab = tabs.find((t) => t.id === tabId)
    if (!tab || !tab.sections[index]) return
    tab.sections[index] = { ...tab.sections[index], ...patch }
    commit(tabs)
  }

  const renameTab = (tabId: string, name: string) => {
    const tabs = cloneTabs(layout)
    const tab = tabs.find((t) => t.id === tabId)
    if (!tab) return
    tab.name = name
    commit(tabs)
  }

  const moveTab = (index: number, delta: number) => {
    const tabs = cloneTabs(layout)
    const target = index + delta
    if (target < 0 || target >= tabs.length) return
    const [tab] = tabs.splice(index, 1)
    tabs.splice(target, 0, tab)
    commit(tabs)
  }

  const deleteTab = (index: number) => {
    if (layout.tabs.length <= 1) return
    const tabs = cloneTabs(layout)
    const [removed] = tabs.splice(index, 1)
    // As seções da aba apagada vão para a aba vizinha, para não sumirem.
    const heir = tabs[Math.max(0, index - 1)]
    heir.sections.push(...removed.sections)
    commit(tabs)
  }

  const addTab = () => {
    const tabs = cloneTabs(layout)
    tabs.push({ id: newTabId(), name: 'Nova aba', sections: [] })
    commit(tabs)
  }

  const resetLayout = () => onChange(createDefaultLayout())

  const finishDrag = () => {
    setDrag(null)
    setDropTarget(null)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap'
        }}
      >
        <p
          style={{
            fontSize: '13px',
            color: 'rgba(255, 255, 255, 0.6)',
            margin: 0,
            lineHeight: 1.5,
            flex: 1,
            minWidth: '260px'
          }}
        >
          Arraste as seções entre as abas ou use as setas para mudar a ordem. Os
          itens de meia linha (1/2) preenchem primeiro a coluna esquerda de cima
          para baixo e depois a coluna direita. Use o olho para ocultar ou
          exibir e o botão de largura para meia linha ou linha inteira. A
          organização vale para todos os jogos.
        </p>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            onClick={addTab}
            style={{
              ...iconBtn,
              width: 'auto',
              padding: '0 12px',
              height: '30px',
              gap: '6px',
              color: '#00ffff',
              borderColor: 'rgba(0, 255, 255, 0.35)',
              fontSize: '12px',
              fontWeight: 600
            }}
          >
            <FontAwesomeIcon icon={faPlus} /> Nova aba
          </button>
          <button
            type="button"
            onClick={resetLayout}
            title="Voltar para as abas Geral e Avançado padrão"
            style={{
              ...iconBtn,
              width: 'auto',
              padding: '0 12px',
              height: '30px',
              gap: '6px',
              fontSize: '12px',
              fontWeight: 600
            }}
          >
            <FontAwesomeIcon icon={faUndo} /> Restaurar padrão
          </button>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          gap: '14px',
          alignItems: 'start'
        }}
      >
        {layout.tabs.map((tab, tabIndex) => {
          const isTabDrop = dropTarget === `tab:${tab.id}`
          return (
            <div
              key={tab.id}
              onDragOver={(e) => {
                if (!drag) return
                e.preventDefault()
                if (
                  dropTarget !== `tab:${tab.id}` &&
                  !dropTarget?.startsWith(`${tab.id}:`)
                )
                  setDropTarget(`tab:${tab.id}`)
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (drag) moveSection(drag, tab.id, tab.sections.length)
                finishDrag()
              }}
              style={{
                background: 'rgba(255, 255, 255, 0.03)',
                border: isTabDrop
                  ? '1px dashed #00ffff'
                  : '1px solid rgba(255, 255, 255, 0.08)',
                borderRadius: '12px',
                padding: '12px',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                minHeight: '120px'
              }}
            >
              <div
                style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
              >
                <input
                  value={tab.name}
                  onChange={(e) => renameTab(tab.id, e.target.value)}
                  onBlur={(e) => {
                    if (!e.target.value.trim()) renameTab(tab.id, 'Nova aba')
                  }}
                  title="Nome da aba"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    background: 'rgba(0, 0, 0, 0.25)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    borderRadius: '6px',
                    color: '#00e5ff',
                    fontSize: '13px',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    padding: '5px 8px',
                    outline: 'none'
                  }}
                />
                <button
                  type="button"
                  title="Mover aba para a esquerda"
                  disabled={tabIndex === 0}
                  onClick={() => moveTab(tabIndex, -1)}
                  style={{
                    ...iconBtn,
                    ...(tabIndex === 0 ? disabledBtn : {})
                  }}
                >
                  <FontAwesomeIcon icon={faArrowLeft} />
                </button>
                <button
                  type="button"
                  title="Mover aba para a direita"
                  disabled={tabIndex === layout.tabs.length - 1}
                  onClick={() => moveTab(tabIndex, 1)}
                  style={{
                    ...iconBtn,
                    ...(tabIndex === layout.tabs.length - 1 ? disabledBtn : {})
                  }}
                >
                  <FontAwesomeIcon icon={faArrowRight} />
                </button>
                <button
                  type="button"
                  title={
                    layout.tabs.length <= 1
                      ? 'É preciso ter ao menos uma aba'
                      : 'Apagar aba (as seções dela vão para a aba ao lado)'
                  }
                  disabled={layout.tabs.length <= 1}
                  onClick={() => deleteTab(tabIndex)}
                  style={{
                    ...iconBtn,
                    color: '#ff5252',
                    ...(layout.tabs.length <= 1 ? disabledBtn : {})
                  }}
                >
                  <FontAwesomeIcon icon={faTrashAlt} />
                </button>
              </div>

              {tab.sections.length === 0 && (
                <div
                  style={{
                    fontSize: '12px',
                    color: 'rgba(255, 255, 255, 0.35)',
                    textAlign: 'center',
                    padding: '18px 8px',
                    border: '1px dashed rgba(255, 255, 255, 0.12)',
                    borderRadius: '8px'
                  }}
                >
                  Arraste seções para cá
                </div>
              )}

              {tab.sections.map((sec, index) => {
                const def = SECTION_BY_ID[sec.id]
                const key = `${tab.id}:${index}`
                const isDragging =
                  drag?.tabId === tab.id && drag.index === index
                const isTarget = dropTarget === key && !isDragging
                return (
                  <div
                    key={sec.id}
                    draggable
                    onDragStart={(e) => {
                      setDrag({ tabId: tab.id, index })
                      e.dataTransfer.effectAllowed = 'move'
                    }}
                    onDragOver={(e) => {
                      if (!drag) return
                      e.preventDefault()
                      e.stopPropagation()
                      if (dropTarget !== key) setDropTarget(key)
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      if (drag) moveSection(drag, tab.id, index)
                      finishDrag()
                    }}
                    onDragEnd={finishDrag}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '7px 8px',
                      borderRadius: '8px',
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '1px solid rgba(255, 255, 255, 0.08)',
                      borderTop: isTarget
                        ? '2px solid #00ffff'
                        : '1px solid rgba(255, 255, 255, 0.08)',
                      opacity: isDragging ? 0.4 : sec.visible ? 1 : 0.45,
                      cursor: 'grab',
                      fontSize: '13px',
                      color: 'rgba(255, 255, 255, 0.85)'
                    }}
                  >
                    <FontAwesomeIcon
                      icon={faGripVertical}
                      style={{ opacity: 0.4, fontSize: '12px' }}
                    />
                    <span
                      style={{
                        minWidth: '18px',
                        fontSize: '11px',
                        fontWeight: 700,
                        color: 'rgba(255, 255, 255, 0.45)',
                        textAlign: 'center',
                        flexShrink: 0
                      }}
                    >
                      {index + 1}
                    </span>
                    <span
                      style={{
                        flex: 1,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        textDecoration: sec.visible ? 'none' : 'line-through'
                      }}
                    >
                      {def?.name || sec.id}
                    </span>
                    <button
                      type="button"
                      title="Subir"
                      disabled={index === 0}
                      onClick={() =>
                        moveSection({ tabId: tab.id, index }, tab.id, index - 1)
                      }
                      style={{
                        ...iconBtn,
                        ...(index === 0 ? disabledBtn : {})
                      }}
                    >
                      <FontAwesomeIcon icon={faArrowUp} />
                    </button>
                    <button
                      type="button"
                      title="Descer"
                      disabled={index === tab.sections.length - 1}
                      onClick={() =>
                        moveSection({ tabId: tab.id, index }, tab.id, index + 2)
                      }
                      style={{
                        ...iconBtn,
                        ...(index === tab.sections.length - 1
                          ? disabledBtn
                          : {})
                      }}
                    >
                      <FontAwesomeIcon icon={faArrowDown} />
                    </button>
                    <button
                      type="button"
                      title={
                        sec.width === 'full'
                          ? 'Ocupa a linha inteira (clique para meia linha)'
                          : 'Ocupa meia linha (clique para a linha inteira)'
                      }
                      onClick={() =>
                        updateSection(tab.id, index, {
                          width: sec.width === 'full' ? 'half' : 'full'
                        })
                      }
                      style={{
                        ...iconBtn,
                        width: '34px',
                        fontWeight: 700,
                        fontSize: '10px'
                      }}
                    >
                      {sec.width === 'full' ? '1/1' : '1/2'}
                    </button>
                    <button
                      type="button"
                      title={sec.visible ? 'Ocultar' : 'Exibir'}
                      onClick={() =>
                        updateSection(tab.id, index, { visible: !sec.visible })
                      }
                      style={{
                        ...iconBtn,
                        color: sec.visible
                          ? '#00ffff'
                          : 'rgba(255, 255, 255, 0.4)'
                      }}
                    >
                      <FontAwesomeIcon
                        icon={sec.visible ? faEye : faEyeSlash}
                      />
                    </button>
                    {layout.tabs.length > 1 && (
                      <select
                        value={tab.id}
                        title="Mover para outra aba"
                        onChange={(e) => {
                          const dst = layout.tabs.find(
                            (t) => t.id === e.target.value
                          )
                          if (dst)
                            moveSection(
                              { tabId: tab.id, index },
                              dst.id,
                              dst.sections.length
                            )
                        }}
                        style={{
                          background: 'rgba(0, 0, 0, 0.35)',
                          border: '1px solid rgba(255, 255, 255, 0.12)',
                          borderRadius: '6px',
                          color: 'rgba(255, 255, 255, 0.8)',
                          fontSize: '11px',
                          height: '26px',
                          maxWidth: '96px',
                          outline: 'none'
                        }}
                      >
                        {layout.tabs.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name || 'Nova aba'}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
