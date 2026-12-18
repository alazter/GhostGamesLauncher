import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faBitbucket,
  faGitAlt,
  faGithub,
  faGitlab
} from '@fortawesome/free-brands-svg-icons'
import type { RecompEntry } from 'common/types/recomp'

export type GitPlatformId =
  | 'github'
  | 'gitlab'
  | 'codeberg'
  | 'bitbucket'
  | 'gitea'
  | 'forgejo'
  | 'git'

export interface GitPlatformInfo {
  id: GitPlatformId
  label: string
}

function extractHostname(url?: string): string {
  const raw = (url || '').trim()
  if (!raw) return ''
  try {
    return new URL(raw).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/**
 * Identifica a plataforma Git (GitHub, GitLab, Codeberg, Bitbucket, Gitea, Forgejo ou Git genérico)
 * a partir da URL do repositório e/ou metadados `host` / `hostName` do catálogo RecompLauncher.
 */
export function resolveGitPlatform(params: {
  url?: string
  host?: RecompEntry['host']
  hostName?: string
}): GitPlatformInfo {
  const hostname = extractHostname(params.url)
  const cleanHostName = (params.hostName || '').trim()
  const lowerHostName = cleanHostName.toLowerCase()

  if (
    hostname === 'github.com' ||
    hostname.endsWith('.github.com') ||
    hostname === 'github.io' ||
    hostname.endsWith('.github.io')
  ) {
    return { id: 'github', label: 'GitHub' }
  }

  if (
    hostname === 'gitlab.com' ||
    hostname.startsWith('gitlab.') ||
    hostname.endsWith('.gitlab.com') ||
    hostname.includes('.gitlab.')
  ) {
    return { id: 'gitlab', label: cleanHostName || 'GitLab' }
  }

  if (hostname === 'codeberg.org' || hostname.endsWith('.codeberg.org')) {
    return { id: 'codeberg', label: 'Codeberg' }
  }

  if (hostname === 'bitbucket.org' || hostname.endsWith('.bitbucket.org')) {
    return { id: 'bitbucket', label: 'Bitbucket' }
  }

  if (
    hostname === 'gitea.com' ||
    hostname === 'gitea.io' ||
    hostname.startsWith('gitea.') ||
    hostname.includes('.gitea.')
  ) {
    return { id: 'gitea', label: cleanHostName || 'Gitea' }
  }

  if (hostname === 'forgejo.org' || hostname.endsWith('.forgejo.org')) {
    return { id: 'forgejo', label: cleanHostName || 'Forgejo' }
  }

  if (params.host === 'gitlab' || lowerHostName.includes('gitlab')) {
    return { id: 'gitlab', label: cleanHostName || 'GitLab' }
  }

  if (lowerHostName.includes('codeberg')) {
    return { id: 'codeberg', label: 'Codeberg' }
  }

  if (lowerHostName.includes('bitbucket')) {
    return { id: 'bitbucket', label: 'Bitbucket' }
  }

  if (lowerHostName.includes('gitea')) {
    return { id: 'gitea', label: cleanHostName || 'Gitea' }
  }

  if (params.host === 'forgejo' || lowerHostName.includes('forgejo')) {
    return { id: 'forgejo', label: cleanHostName || hostname || 'Forgejo' }
  }

  if (params.host === 'github' || lowerHostName.includes('github')) {
    return { id: 'github', label: cleanHostName || 'GitHub' }
  }

  if (hostname && hostname !== 'recomplauncher.com') {
    return { id: 'git', label: cleanHostName || hostname }
  }

  return { id: 'git', label: cleanHostName || 'Git' }
}

interface Props {
  url?: string
  host?: RecompEntry['host']
  hostName?: string
  size?: number
}

/** Ícone vetorial da plataforma Git do projeto (GitHub, GitLab, Codeberg, Bitbucket, Forgejo, Gitea ou Git). */
export default function GitPlatformIcon({
  url,
  host,
  hostName,
  size = 14
}: Props) {
  const platform = resolveGitPlatform({ url, host, hostName })

  if (platform.id === 'github') {
    return (
      <FontAwesomeIcon
        icon={faGithub}
        style={{ fontSize: `${size}px` }}
        aria-hidden="true"
      />
    )
  }

  if (platform.id === 'gitlab') {
    return (
      <FontAwesomeIcon
        icon={faGitlab}
        style={{ fontSize: `${size}px` }}
        aria-hidden="true"
      />
    )
  }

  if (platform.id === 'bitbucket') {
    return (
      <FontAwesomeIcon
        icon={faBitbucket}
        style={{ fontSize: `${size}px` }}
        aria-hidden="true"
      />
    )
  }

  if (platform.id === 'codeberg') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
        style={{ display: 'block', flexShrink: 0 }}
      >
        <path d="M12 2.2C6.59 2.2 2.2 6.59 2.2 12c0 2.09.66 4.03 1.78 5.62l7.75-10.02c.13-.17.41-.17.54 0l7.75 10.02A9.74 9.74 0 0 0 21.8 12c0-5.41-4.39-9.8-9.8-9.8zm.43 6.95 5.45 10.35A9.75 9.75 0 0 1 12 21.8c-1.82 0-3.52-.5-4.98-1.36l4.98-11.29c.09-.2.34-.2.43 0z" />
      </svg>
    )
  }

  if (platform.id === 'forgejo') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        style={{ display: 'block', flexShrink: 0 }}
      >
        <circle cx="7" cy="6" r="2.2" />
        <circle cx="17" cy="6" r="2.2" />
        <circle cx="7" cy="18" r="2.2" />
        <path d="M7 8.2v7.6" />
        <path d="M17 8.2c0 3.2-2.2 4.8-5.4 4.8H7" />
      </svg>
    )
  }

  return (
    <FontAwesomeIcon
      icon={faGitAlt}
      style={{ fontSize: `${size}px` }}
      aria-hidden="true"
    />
  )
}
