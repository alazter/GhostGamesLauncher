import type { KeyboardEvent, MouseEvent, SyntheticEvent } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faExternalLinkAlt, faStore } from '@fortawesome/free-solid-svg-icons'
import NeonIcon from 'frontend/components/UI/NeonIcon'
import GitPlatformIcon, {
  resolveGitPlatform
} from 'frontend/screens/ExternalGames/Recomp/GitPlatformIcon'
import { recompLauncherUrl } from 'frontend/screens/ExternalGames/Recomp/recompLinks'
import './index.css'

const isHttp = (value?: string) => Boolean(value && /^https?:\/\//i.test(value))

/** Link direto do jogo no site de origem (recomp: página no RecompLauncher). */
export function gameSiteUrl(game: {
  providerId?: string
  id?: string
  pageUrl?: string
}): string {
  if (game.providerId === 'recomp' && game.id)
    return recompLauncherUrl(game.id.replace(/^recomp:/, ''))
  if (isHttp(game.pageUrl)) return game.pageUrl as string
  if (isHttp(game.id)) return game.id as string
  return ''
}

/** Página inicial do site (loja) a partir do link do jogo. */
export function storeHomeUrl(url?: string): string {
  if (!isHttp(url)) return ''
  try {
    return `${new URL(url as string).origin}/`
  } catch {
    return ''
  }
}

// O clique no ícone nunca chega ao card (que abre detalhes/configurações).
const stop = (event: SyntheticEvent) => event.stopPropagation()

const open = (url: string) => (event: MouseEvent) => {
  event.preventDefault()
  event.stopPropagation()
  window.api.openExternalUrl(url)
}

const openByKey = (url: string) => (event: KeyboardEvent) => {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  event.stopPropagation()
  window.api.openExternalUrl(url)
}

/**
 * Ícone neon "abrir no navegador" para cards que já são <button> (sem botão dentro de botão):
 * um span com role="button", no canto inferior esquerdo do card.
 */
export function CardExternalLink({
  url,
  siteName,
  size = 13,
  className = ''
}: {
  url?: string
  siteName?: string
  size?: number
  className?: string
}) {
  if (!url) return null
  const label = `Abrir a página do jogo${siteName ? ` em ${siteName}` : ''} no navegador`
  return (
    <span
      role="button"
      tabIndex={0}
      className={`ghostCardLinkBtn ${className}`.trim()}
      title={`${label} (${url})`}
      aria-label={label}
      onClick={open(url)}
      onMouseDown={stop}
      onPointerDown={stop}
      onKeyDown={openByKey(url)}
    >
      <NeonIcon kind="external" size={size} />
    </span>
  )
}

/**
 * Botões dos cards de Downloads: página do jogo, página da loja e repositório Git (recomps),
 * todos abrindo no navegador. Mesmo formato dos botões de ícone da linha de ações do card.
 */
export function CardLinkButtons({
  pageUrl,
  storeName,
  storeUrl,
  repoUrl,
  repoHost,
  repoHostName,
  buttonClassName = 'ghostCardLinkRowBtn'
}: {
  pageUrl?: string
  storeName?: string
  storeUrl?: string
  repoUrl?: string
  repoHost?: Parameters<typeof resolveGitPlatform>[0]['host']
  repoHostName?: string
  buttonClassName?: string
}) {
  const store = storeUrl || storeHomeUrl(pageUrl)
  const site = storeName ? ` em ${storeName}` : ''
  if (!pageUrl && !store && !repoUrl) return null
  return (
    <>
      {pageUrl && (
        <button
          type="button"
          className={buttonClassName}
          title={`Abrir a página do jogo${site} no navegador (${pageUrl})`}
          aria-label={`Abrir a página do jogo${site} no navegador`}
          onClick={open(pageUrl)}
        >
          <FontAwesomeIcon icon={faExternalLinkAlt} />
        </button>
      )}
      {store && (
        <button
          type="button"
          className={buttonClassName}
          title={`Abrir a loja${site} no navegador (${store})`}
          aria-label={`Abrir a loja${site} no navegador`}
          onClick={open(store)}
        >
          <FontAwesomeIcon icon={faStore} />
        </button>
      )}
      {isHttp(repoUrl) && (
        <button
          type="button"
          className={buttonClassName}
          title={`Abrir o projeto no ${resolveGitPlatform({ url: repoUrl, host: repoHost, hostName: repoHostName }).label} (${repoUrl})`}
          aria-label="Abrir a página do projeto no navegador"
          onClick={open(repoUrl as string)}
        >
          <GitPlatformIcon
            url={repoUrl}
            host={repoHost}
            hostName={repoHostName}
            size={14}
          />
        </button>
      )}
    </>
  )
}
