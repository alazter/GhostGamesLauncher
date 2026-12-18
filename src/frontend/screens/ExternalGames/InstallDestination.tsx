import { useEffect, useId, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faCheckCircle,
  faChevronDown,
  faClock,
  faFolder,
  faFolderOpen,
  faHardDrive,
  faPlus,
  faShieldAlt
} from '@fortawesome/free-solid-svg-icons'
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import { freeSpaceLabel, installedSizeBytes } from './gameDetailsMetadata'

type Props = {
  paths: string[]
  value: string
  installedDirectory?: string
  installedSize?: string
  busy: boolean
  isPlaying: boolean
  isReplacement: boolean
  actionLabel: string
  actionIcon: IconDefinition
  status?: string
  onChange: (path: string) => void
  onAdd: () => void
  onManage: () => void
  onAction: () => void
  /** Adiciona o jogo à fila manual em Downloads ("Baixar mais tarde") sem iniciar o download. */
  onQueueLater?: () => void
  isQueuedLater?: boolean
  /** false esconde o botão principal (a ação fica em outro lugar, ex.: Instalar da versão do recomp). */
  showAction?: boolean
  /** Linha extra abaixo do seletor (ex.: pasta final do recomp). */
  hint?: string
  /** Nome de cada pasta na lista (ex.: rótulo do HD detectado: "Jogos (T:)"). */ pathLabels?: Record<
    string,
    string
  >
  /** Espaço livre já conhecido por pasta (ex.: lido do HD na detecção); evita abrir o PowerShell para cada uma. */
  knownFree?: Record<string, number>

  /**
   * "inline": seletor compacto para ficar na mesma linha dos botões (ex.: Instalar/histórico/pasta/GitHub do recomp).   * Gerenciar/Adicionar pasta ficam no topo do card (quem usa o seletor mostra); dica e GhostShield ficam no tooltip.
   */
  variant?: 'inline'
}

export default function InstallDestination(props: Props) {
  const id = useId()
  const pathsKey = JSON.stringify([
    ...new Set([...props.paths, props.value].filter(Boolean))
  ])
  const knownFreeKey = JSON.stringify(props.knownFree || {})
  const [space, setSpace] = useState<{
    key: string
    values: Record<string, number | undefined>
    loading: boolean
  }>({ key: '', values: {}, loading: true })
  useEffect(() => {
    let current = true
    let request = 0
    const refresh = async () => {
      const generation = ++request
      setSpace({ key: pathsKey, values: {}, loading: true })
      const paths = JSON.parse(pathsKey) as string[]
      const known = JSON.parse(knownFreeKey) as Record<string, number>
      const entries = await Promise.all(
        paths.map(async (path) => {
          if (Number.isFinite(known[path]) && known[path] > 0)
            return [path, known[path]] as const
          try {
            const data = await window.api.checkDiskSpace(path)
            return [
              path,
              Number.isFinite(data.free) && data.free >= 0 && data.diskSize > 0
                ? data.free
                : undefined
            ] as const
          } catch {
            return [path, undefined] as const
          }
        })
      )
      if (current && request === generation)
        setSpace({
          key: pathsKey,
          values: Object.fromEntries(entries),
          loading: false
        })
    }
    void refresh()
    window.addEventListener('focus', refresh)
    return () => {
      current = false
      window.removeEventListener('focus', refresh)
    }
  }, [pathsKey, knownFreeKey])
  const free = space.key === pathsKey ? space.values[props.value] : undefined
  const loading = space.key !== pathsKey || space.loading
  const required = installedSizeBytes(props.installedSize)
  const insufficient =
    !props.isPlaying &&
    !props.isReplacement &&
    free !== undefined &&
    required !== undefined &&
    free < required
  const paths = JSON.parse(pathsKey) as string[]
  const optionText = (path: string) =>
    `${props.pathLabels?.[path] ? `${props.pathLabels[path]} · ` : ''}${path}${
      path === props.installedDirectory ? ' (Pasta atual do jogo)' : ''
    }${
      space.values[path] !== undefined && space.key === pathsKey
        ? ` — ${freeSpaceLabel(space.values[path])}`
        : ''
    }`

  if (props.variant === 'inline') {
    const warning = insufficient
      ? `Espaço insuficiente para o jogo instalado (${props.installedSize}). Escolha outro HD ou libere espaço no disco.`
      : ''
    const tooltip = [
      `Instalar em: ${props.value || 'selecione um HD'}`,
      'O HD escolhido vira o padrão dos próximos recomps até você trocar aqui',
      loading ? 'Consultando espaço…' : freeSpaceLabel(free),
      props.hint,
      warning,
      'Instalação automatizada · GhostShield'
    ]
      .filter(Boolean)
      .join('\n')
    return (
      <span className="gdpInlineDestination">
        <span
          className={`gdpDestination gdpDestinationInline${insufficient ? ' insufficient' : ''}`}
          title={tooltip}
        >
          <FontAwesomeIcon icon={faHardDrive} aria-hidden="true" />
          <select
            id={id}
            value={props.value}
            aria-label="Instalar em (HD/pasta)"
            aria-describedby={`${id}-free`}
            onChange={(e) => props.onChange(e.target.value)}
          >
            {paths.map((path) => (
              <option key={path} value={path}>
                {optionText(path)}
              </option>
            ))}
          </select>
          <span className="gdpSelectedPath" aria-hidden="true">
            {props.value || 'Selecione um HD'}
          </span>
          <span className="gdpFreeSpace" id={`${id}-free`} role="status">
            {loading
              ? 'Consultando…'
              : insufficient
                ? `${freeSpaceLabel(free)} · sem espaço`
                : freeSpaceLabel(free)}
          </span>
          <FontAwesomeIcon
            className="gdpDestinationChevron"
            icon={faChevronDown}
            aria-hidden="true"
          />
        </span>
        {warning && (
          <span className="gdpInlineWarning" role="alert">
            {warning}
          </span>
        )}
      </span>
    )
  }

  return (
    <>
      <div className="gdpInstallHeading">
        <label htmlFor={id}>Instalar em</label>
        <span className="gdpInstallHeadingActions">
          <button
            type="button"
            className="gdpButton gdpTextButton"
            title="Gerenciar as pastas de instalação"
            onClick={props.onManage}
          >
            <FontAwesomeIcon icon={faFolderOpen} /> Gerenciar pastas
          </button>
          <button
            type="button"
            className="gdpButton gdpTextButton"
            title="Adicionar uma pasta/HD de instalação"
            onClick={props.onAdd}
          >
            <FontAwesomeIcon icon={faPlus} /> Adicionar pasta
          </button>
        </span>
      </div>
      {props.status && (
        <p className="gdpInstallStatus" role="status">
          {props.status}
        </p>
      )}
      <div className="gdpInstallRow">
        <div className={`gdpDestination${insufficient ? ' insufficient' : ''}`}>
          <FontAwesomeIcon icon={faFolder} aria-hidden="true" />
          <select
            id={id}
            value={props.value}
            onChange={(e) => props.onChange(e.target.value)}
            aria-describedby={`${id}-free`}
          >
            {paths.map((path) => (
              <option key={path} value={path}>
                {optionText(path)}
              </option>
            ))}
          </select>
          <span className="gdpFreeSpace" id={`${id}-free`} role="status">
            {loading ? 'Consultando espaço…' : freeSpaceLabel(free)}
          </span>
          <span className="gdpSelectedPath" aria-hidden="true">
            {props.value || 'Selecione uma pasta'}
          </span>
          <FontAwesomeIcon
            className="gdpDestinationChevron"
            icon={faChevronDown}
            aria-hidden="true"
          />
        </div>
        <div className="gdpInstallActionGroup">
          {props.showAction !== false && (
            <button
              type="button"
              className={`gdpButton gdpPrimary${props.isPlaying ? ' play' : ''}`}
              onClick={props.onAction}
              disabled={props.busy || insufficient}
              aria-describedby={insufficient ? `${id}-warning` : undefined}
            >
              <FontAwesomeIcon icon={props.actionIcon} />{' '}
              {props.busy ? 'Preparando…' : props.actionLabel}
            </button>
          )}
          {!props.isPlaying && props.onQueueLater && (
            <button
              type="button"
              className={`gdpButton gdpQueueLaterBtn${props.isQueuedLater ? ' active' : ''}`}
              onClick={props.onQueueLater}
              disabled={props.busy}
              title={
                props.isQueuedLater
                  ? 'Na fila manual em Downloads (Baixar mais tarde) · clique para abrir Downloads'
                  : 'Baixar mais tarde (adicionar à fila manual em Downloads sem iniciar agora)'
              }
              aria-label={
                props.isQueuedLater
                  ? 'Abrir fila manual em Downloads'
                  : 'Baixar mais tarde (adicionar à fila manual em Downloads)'
              }
            >
              <FontAwesomeIcon
                icon={props.isQueuedLater ? faCheckCircle : faClock}
              />
            </button>
          )}
        </div>
      </div>
      {props.hint && <p className="gdpInstallStatus">{props.hint}</p>}
      {insufficient && (
        <p className="gdpSpaceWarning" role="alert" id={`${id}-warning`}>
          Espaço insuficiente para o jogo instalado ({props.installedSize}).
          Escolha outra pasta ou libere espaço no disco.
        </p>
      )}
      <div className="gdpInstallFoot">
        <span>
          <FontAwesomeIcon icon={faShieldAlt} /> Instalação automatizada ·
          GhostShield
        </span>
      </div>
    </>
  )
}
