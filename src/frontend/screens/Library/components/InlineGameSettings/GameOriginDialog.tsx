import { ReactNode, useState } from 'react'
import { Runner } from 'common/types'
import { DialogContent, DialogFooter } from 'frontend/components/UI/Dialog'
import StoreLogos from 'frontend/components/UI/StoreLogos'
import SideLoad from 'frontend/assets/heroic-icon.svg?react'
import {
  getOriginStores,
  setGameStoreAssignment
} from 'frontend/helpers/gameStoreOrigin'

type Props = {
  appName: string
  currentStoreId: string
  onClose: () => void
}

/**
 * Escolha da origem do jogo (de qual loja/fonte ele vem). Grava a mesma
 * atribuição usada pelo painel esquerdo, filtros e Edição em Massa.
 */
export default function GameOriginDialog({
  appName,
  currentStoreId,
  onClose
}: Props) {
  const [stores] = useState(() => getOriginStores())
  const [selected, setSelected] = useState(currentStoreId)

  const save = () => {
    if (selected !== currentStoreId) {
      setGameStoreAssignment(appName, selected)
    }
    onClose()
  }

  const tile = (
    id: string,
    name: string,
    icon: ReactNode,
    hint?: string
  ) => {
    const active = selected === id
    return (
      <button
        key={id || 'none'}
        type="button"
        onClick={() => setSelected(id)}
        title={hint || name}
        aria-pressed={active}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          padding: '9px 12px',
          borderRadius: '10px',
          border: active
            ? '1px solid rgba(0, 255, 255, 0.7)'
            : '1px solid rgba(255, 255, 255, 0.1)',
          background: active
            ? 'rgba(0, 255, 255, 0.1)'
            : 'rgba(255, 255, 255, 0.05)',
          color: active ? '#00ffff' : 'rgba(255, 255, 255, 0.85)',
          fontSize: '14px',
          fontWeight: active ? 600 : 500,
          cursor: 'pointer',
          textAlign: 'left',
          minWidth: 0
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            width: 20,
            height: 20,
            flexShrink: 0,
            alignItems: 'center',
            justifyContent: 'center'
          }}
        >
          {icon}
        </span>
        <span
          style={{
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis'
          }}
        >
          {name}
        </span>
      </button>
    )
  }

  return (
    <div className="GameOriginDialog" style={{ minWidth: 'min(520px, 80vw)' }}>
      <DialogContent>
        <p style={{ margin: '0 0 12px', opacity: 0.75, fontSize: '13px' }}>
          Escolha de onde o jogo vem. A origem aparece no painel do jogo, no
          card Versão (Loja) e decide em qual página de loja ele é listado.
        </p>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
            gap: '8px',
            maxHeight: '50vh',
            overflowY: 'auto'
          }}
        >
          {tile(
            '',
            'Sem loja (Sideload)',
            <SideLoad style={{ width: '100%', height: '100%' }} />,
            'Remove a origem atribuída'
          )}
          {stores.map((store) =>
            tile(
              store.id,
              store.name || store.id,
              <StoreLogos runner={store.id as Runner} />
            )
          )}
        </div>
      </DialogContent>
      <DialogFooter>
        <button type="button" className="button is-secondary" onClick={onClose}>
          Cancelar
        </button>
        <button type="button" className="button is-success" onClick={save}>
          Salvar
        </button>
      </DialogFooter>
    </div>
  )
}
