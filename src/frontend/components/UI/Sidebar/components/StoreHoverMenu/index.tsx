import { createPortal } from 'react-dom'
import { useNavigate, useLocation } from 'react-router-dom'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faSteam, faAmazon } from '@fortawesome/free-brands-svg-icons'
import EpicLogo from 'frontend/assets/epic-logo.svg?react'
import GOGLogo from 'frontend/assets/gog-logo.svg?react'
import './index.css'

interface StoreHoverMenuProps {
  onClose?: () => void
  anchorRect?: DOMRect | null
  onMouseEnter?: () => void
  onMouseLeave?: () => void
}

interface StoreOption {
  key: string
  name: string
  url: string
  icon?: any
  customIcon?: React.ReactNode
}

const STORES_LIST: StoreOption[] = [
  {
    key: 'epic',
    name: 'Epic Games',
    url: '/store/epic',
    customIcon: <EpicLogo />
  },
  { key: 'steam', name: 'Steam', url: '/store/steam', icon: faSteam },
  { key: 'gog', name: 'GOG', url: '/store/gog', customIcon: <GOGLogo /> },
  { key: 'amazon', name: 'Amazon Games', url: '/store/amazon', icon: faAmazon }
]

export default function StoreHoverMenu({
  onClose,
  anchorRect,
  onMouseEnter,
  onMouseLeave
}: StoreHoverMenuProps) {
  const navigate = useNavigate()
  const location = useLocation()

  const currentStore = location.pathname.startsWith('/store/')
    ? location.pathname.replace('/store/', '')
    : localStorage.getItem('ghost_last_selected_store') || 'epic'

  const handleSelectStore = (storeKey: string, storeUrl: string) => {
    localStorage.setItem('ghost_last_selected_store', storeKey)
    navigate(storeUrl)
    if (onClose) onClose()
  }

  const fixedStyle: React.CSSProperties = anchorRect
    ? {
        position: 'fixed',
        left: `${anchorRect.right + 12}px`,
        top: `${anchorRect.top + anchorRect.height / 2}px`,
        transform: 'translateY(-50%)',
        zIndex: 999999
      }
    : {
        position: 'fixed',
        left: '80px',
        top: '180px',
        zIndex: 999999
      }

  return createPortal(
    <div
      className="StoreHoverMenu"
      style={fixedStyle}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {STORES_LIST.map((store) => {
        const isActive = currentStore === store.key
        return (
          <button
            key={store.key}
            type="button"
            className={`StoreHoverMenu__item ${isActive ? 'active' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              handleSelectStore(store.key, store.url)
            }}
          >
            <span className="StoreHoverMenu__icon">
              {store.customIcon ? (
                store.customIcon
              ) : (
                <FontAwesomeIcon icon={store.icon} />
              )}
            </span>
            <span>{store.name}</span>
          </button>
        )
      })}
    </div>,
    document.body
  )
}
