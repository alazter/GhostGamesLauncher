import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faCheckCircle,
  faClock,
  faCodeBranch,
  faCog,
  faDownload,
  faExclamationTriangle,
  faFolderOpen,
  faSearch,
  faShieldAlt,
  faSpinner,
  faSyncAlt,
  faTimes,
  faTrashAlt,
  faWrench
} from '@fortawesome/free-solid-svg-icons'
import { faGithub, faGitlab } from '@fortawesome/free-brands-svg-icons'
import type { RecompListItem, RecompState } from 'common/types/recomp'
import fallbackImage from 'frontend/assets/heroic_card.jpg'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader
} from 'frontend/components/UI/Dialog'
import AutoScroll from './AutoScroll'
import RecompLogo from './RecompLogo'
import { buildCompatibleRomInfo } from './romCompatibility'
import './recomp.css'

const PAGE_SIZE = 60

const ROM_METHOD: Record<string, string> = {
  dump: 'dump conhecido',
  header: 'ID do cabeçalho',
  name: 'pelo nome',
  manual: 'escolhida por você'
}

const fileName = (path?: string) => (path ? path.split(/[\\/]/).pop() : '')

const formatBytes = (bytes: number) => {
  if (!bytes) return '0 MB'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(unit > 1 ? 1 : 0)} ${units[unit]}`
}

const formatDate = (value?: string) => {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}

function errorText(error: unknown) {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/** Pastas, atualização automática e créditos do Recomp (segmento Recomp e Configurações de Buscar Jogos). */
export function SetupView({
  state,
  onDone,
  onCancel
}: {
  state: RecompState
  onDone: (next: RecompState) => void
  onCancel?: () => void
}) {
  const [installDirectory, setInstallDirectory] = useState(
    state.settings.installDirectory
  )
  const [romsDirectory, setRomsDirectory] = useState(
    state.settings.romsDirectory
  )
  const [autoUpdate, setAutoUpdate] = useState(state.settings.autoUpdate)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const pick = async (kind: 'install' | 'roms') => {
    // Abre o seletor no caminho que já está no campo (digitado ou salvo).
    const folder = await window.api.recompPickFolder(
      kind,
      kind === 'install' ? installDirectory : romsDirectory
    )
    if (!folder) return
    if (kind === 'install') setInstallDirectory(folder)
    else setRomsDirectory(folder)
  }

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      onDone(
        await window.api.recompSaveSettings({
          installDirectory,
          romsDirectory,
          autoUpdate
        })
      )
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="recompSetup">
      <div className="recompSetupHeader">
        <RecompLogo size={34} />
        <div>
          <h2>
            {state.configured ? 'Pastas do Recomp' : 'Configurar o Recomp'}
          </h2>
          <p>
            Recomps são versões nativas para PC de jogos de console. Você usa a
            sua própria ROM ou imagem de disco e o Ghost baixa, instala e mantém
            o recomp atualizado.
          </p>
        </div>
      </div>

      <div className="recompSetupField">
        <span className="recompSetupLabel">
          1. Pasta de instalação dos recomps
        </span>
        <div className="recompSetupRow">
          <input
            value={installDirectory}
            onChange={(event) => setInstallDirectory(event.target.value)}
            placeholder="Ex.: D:\Jogos\Recomps"
            spellCheck={false}
          />
          <button type="button" onClick={() => void pick('install')}>
            <FontAwesomeIcon icon={faFolderOpen} /> Escolher
          </button>
        </div>
        <small>
          Cada recomp ganha uma pasta própria aqui dentro. Saves, configurações,
          cache de build e de shaders e arquivos temporários dos recomps, que
          antes iam para o disco C: (AppData\Local, AppData\Roaming e Temp),
          agora ficam na pasta de cada recomp, dentro deste diretório. Os jogos
          normais não mudam. O backup do Ghost e a nuvem acham os saves no
          caminho novo e no antigo.
        </small>
      </div>

      <div className="recompSetupField">
        <span className="recompSetupLabel">
          2. Pasta das suas ROMs e imagens de disco
        </span>
        <div className="recompSetupRow">
          <input
            value={romsDirectory}
            onChange={(event) => setRomsDirectory(event.target.value)}
            placeholder="Ex.: T:\Jogos\Emuladores\RetroBat\roms"
            spellCheck={false}
          />
          <button type="button" onClick={() => void pick('roms')}>
            <FontAwesomeIcon icon={faFolderOpen} /> Escolher
          </button>
        </div>
        <small>
          As subpastas também são lidas. Pode ser a pasta principal (ex.:
          RetroBat\roms): o Ghost lê as subpastas por console e associa cada ROM
          ao recomp certo pelo dump, pelo cabeçalho ou pelo nome. Dá para colar
          o caminho no campo.
        </small>
        <RomFolderTip />
      </div>

      <label className="recompSetupCheck">
        <input
          type="checkbox"
          checked={autoUpdate}
          onChange={(event) => setAutoUpdate(event.target.checked)}
        />
        Atualizar os recomps instalados automaticamente quando sair versão nova
      </label>

      {error && <div className="recompError">{error}</div>}

      <div className="recompSetupActions">
        {onCancel && (
          <button type="button" className="recompGhostBtn" onClick={onCancel}>
            Cancelar
          </button>
        )}
        <button
          type="button"
          className="recompPrimaryBtn"
          disabled={!installDirectory || !romsDirectory || saving}
          onClick={() => void save()}
        >
          {saving ? (
            <FontAwesomeIcon icon={faSpinner} spin />
          ) : (
            <FontAwesomeIcon icon={faCheckCircle} />
          )}
          {state.configured ? 'Salvar' : 'Salvar e ver os recomps'}
        </button>
      </div>
      <p className="recompCredit">
        Catálogo:{' '}
        <a
          href="#"
          onClick={(event) => {
            event.preventDefault()
            window.api.openExternalUrl(
              'https://github.com/elripalda/RecompLauncher'
            )
          }}
        >
          RecompLauncher
        </a>{' '}
        (GPL-3.0). Cada recomp pertence ao seu desenvolvedor.
      </p>
    </section>
  )
}

const ROM_TIP_SEEN = 'ghost.recompRomTipSeen'

/**
 * Recomendação de guardar jogo, atualizações e DLCs dentro da pasta de ROMs. Na tela de pastas fica sempre;
 * antes da primeira instalação aparece com "Entendi", e some depois de visto.
 */
export function RomFolderTip({
  dismissible = false
}: {
  dismissible?: boolean
}) {
  const [hidden, setHidden] = useState(
    () => dismissible && localStorage.getItem(ROM_TIP_SEEN) === '1'
  )
  if (hidden) return null
  return (
    <div className="recompRomTip" role="note">
      <FontAwesomeIcon icon={faExclamationTriangle} />
      <span>
        <strong>Deixe tudo dentro da pasta de ROMs:</strong> o jogo, as
        atualizações e as DLCs, em qualquer subpasta (ex.: roms\switch e
        roms\switch updates e dlcs). Assim o Ghost acha sozinho a versão certa e
        instala o recomp completo.
      </span>
      {dismissible && (
        <button
          type="button"
          onClick={() => {
            localStorage.setItem(ROM_TIP_SEEN, '1')
            setHidden(true)
          }}
        >
          Entendi
        </button>
      )}
    </div>
  )
}

export function RomLine({
  item,
  onClear
}: {
  item: RecompListItem
  onClear?: () => void
}) {
  const compatible = buildCompatibleRomInfo(item)
  if (item.rom) {
    const isIncompatible = Boolean(item.rom.unverified || item.rom.warning)
    const hasCompatInfo = Boolean(
      compatible.description || compatible.details.length > 0
    )
    const tooltip = item.rom.warning
      ? `${item.rom.path}\n\n${item.rom.warning}${
          compatible.plainText ? `\n\nCompatível: ${compatible.plainText}` : ''
        }`
      : item.rom.unverified
        ? `${item.rom.path}\n\nO RecompLauncher informa a ROM exata deste recomp e este arquivo não conferiu (pode ser outra revisão, região ou formato).${
            compatible.plainText
              ? `\n\nCompatível: ${compatible.plainText}`
              : ''
          }`
        : item.rom.path

    return (
      <>
        <div
          className={`recompRom ${isIncompatible ? 'unverified' : 'ok'}`}
          title={tooltip}
        >
          <FontAwesomeIcon
            icon={isIncompatible ? faExclamationTriangle : faCheckCircle}
          />
          {/* Nome da ROM em até duas linhas e, embaixo, como o Ghost achou a ROM. */}
          <span className="recompRomText">
            <AutoScroll className="recompRomName">
              {fileName(item.rom.path)}
            </AutoScroll>
            <em>
              {item.rom.warning ||
                (item.rom.unverified
                  ? 'Achada pelo nome, mas não confere com a ROM do RecompLauncher'
                  : item.romHow === 'self' && !item.prepare
                    ? `${ROM_METHOD[item.rom.method]} · configura a ROM no próprio launcher ao abrir`
                    : ROM_METHOD[item.rom.method])}
            </em>
          </span>
          {/* ROM errada: desfaz a escolha (manual) ou faz o Ghost ignorar esta ROM (automática). */}
          {onClear && (
            <button
              type="button"
              className="recompRomClear"
              title="Não é esta ROM: desfazer"
              aria-label="Desfazer a ROM escolhida"
              onClick={(event) => {
                event.stopPropagation()
                onClear()
              }}
            >
              <FontAwesomeIcon icon={faTimes} />
            </button>
          )}
        </div>
        {isIncompatible && hasCompatInfo && (
          <AutoScroll
            vertical
            className="recompRomHint incompatible"
            title={compatible.plainText}
          >
            <b>ROM compatível:</b>{' '}
            {compatible.description || compatible.details.join(' · ')}
            {compatible.description && compatible.details.length > 0 && (
              <span className="recompRomHintMeta">
                {compatible.details.join(' · ')}
              </span>
            )}
          </AutoScroll>
        )}
      </>
    )
  }
  if (item.romHow === 'none')
    return <div className="recompRom muted">Não precisa de ROM</div>
  return (
    <>
      <div
        className="recompRom missing"
        title={compatible.plainText || item.romLabel || item.needs}
      >
        <FontAwesomeIcon icon={faExclamationTriangle} />
        <AutoScroll>
          ROM não encontrada
          {item.romExtensions.length > 0 && (
            <em> ({item.romExtensions.map((ext) => `.${ext}`).join(', ')})</em>
          )}
        </AutoScroll>
      </div>
      {/* O que este recomp aceita, direto do recomplauncher.json do desenvolvedor. */}
      {(compatible.description || compatible.details.length > 0) && (
        <AutoScroll
          vertical
          className="recompRomHint"
          title={compatible.plainText}
        >
          <b>Aceita:</b>{' '}
          {compatible.description || compatible.details.join(' · ')}
          {compatible.description && compatible.details.length > 0 && (
            <span className="recompRomHintMeta">
              {compatible.details.join(' · ')}
            </span>
          )}
          <span>
            {' '}
            Coloque na sua pasta de ROMs: o Ghost reconhece e prepara sozinho.
          </span>
        </AutoScroll>
      )}
    </>
  )
}

export type RecompAction =
  | 'install'
  | 'queueManual'
  | 'removeManual'
  | 'reapply'
  | 'uninstall'
  | 'rom'
  | 'clearRom'
  | 'cancel'
  | 'dismiss'

/** Progresso, mensagens e botões de um recomp (card do catálogo e página de detalhes). */
/** Selo com a ordem na fila de instalação de recomps (1, 2, 3…). */
export function QueueBadge({
  position,
  className = ''
}: {
  position: number
  className?: string
}) {
  return (
    <span
      className={`recompQueueBadge${position === 1 ? ' active' : ''}${className ? ` ${className}` : ''}`}
      title={
        position === 1
          ? 'Instalando agora'
          : `${position}º na fila de instalação`
      }
    >
      {position}
    </span>
  )
}

const SCAN_LABELS = {
  green: {
    label: 'Seguro',
    title:
      'Seguro: o arquivo desta versão passou na checagem antivírus do RecompLauncher'
  },
  yellow: {
    label: 'Atenção',
    title:
      'Atenção: a checagem antivírus do RecompLauncher teve alertas neste arquivo (muitas vezes falso positivo). Confira antes de instalar'
  },
  pending: {
    label: 'Em verificação',
    title: 'O RecompLauncher ainda está checando o arquivo desta versão'
  },
  red: {
    label: 'Bloqueado',
    title:
      'Bloqueado: a checagem antivírus do RecompLauncher marcou este arquivo como suspeito'
  }
} as const

/** Selo "Seguro" (checagem antivírus do RecompLauncher) e os outros estados da checagem. */
export function ScanBadge({
  scan,
  className = ''
}: {
  scan?: 'green' | 'yellow' | 'pending' | 'red'
  className?: string
}) {
  if (!scan) return null
  const { label, title } = SCAN_LABELS[scan]
  return (
    <span
      className={`recompScanBadge ${scan}${className ? ` ${className}` : ''}`}
      title={title}
    >
      <FontAwesomeIcon
        icon={scan === 'green' ? faShieldAlt : faExclamationTriangle}
      />{' '}
      {label}
    </span>
  )
}

export function RecompActions({
  item,
  state,
  busy,
  onAction,
  part = 'all'
}: {
  item: RecompListItem
  state: RecompState
  busy: boolean
  onAction: (action: RecompAction, id: string) => void
  /** 'status': só progresso e mensagens; 'buttons': só os botões (linha de versão nos detalhes). */
  part?: 'all' | 'status' | 'buttons'
}) {
  const job = state.jobs[item.id]
  const running = job && !['done', 'error'].includes(job.status)
  const inManualQueue = Boolean(state.manualQueue?.[item.id])
  const installed = state.installed[item.id] || item.installed
  const updateAvailable = Boolean(
    installed && item.tag && installed.tag !== item.tag
  )
  const percent =
    job && job.total
      ? Math.min(100, Math.round((job.bytes / job.total) * 100))
      : undefined
  const needsPrepare = installed && item.prepare && installed.prepared === false
  const showStatus = part !== 'buttons'
  const showButtons = part !== 'status'
  // Avisos antes de trocar uma ROM já detectada ou de instalar sem a ROM.
  const [confirm, setConfirm] = useState<'rom' | 'install'>()
  const needsRom = item.romHow !== 'none'
  const chooseRom = () =>
    item.rom && item.rom.method !== 'manual'
      ? setConfirm('rom')
      : onAction('rom', item.id)
  const install = () =>
    needsRom && !item.rom ? setConfirm('install') : onAction('install', item.id)
  return (
    <>
      {confirm && (
        <Dialog
          showCloseButton
          onClose={() => setConfirm(undefined)}
          className="recompConfirmDialog"
        >
          <DialogHeader>
            {confirm === 'rom'
              ? 'A ROM deste jogo já foi detectada'
              : 'Baixe a ROM antes de instalar'}
          </DialogHeader>
          <DialogContent>
            {confirm === 'rom' && item.rom
              ? (() => {
                  const compat = buildCompatibleRomInfo(item)
                  const isIncompatible = Boolean(
                    item.rom.unverified || item.rom.warning
                  )
                  return (
                    <>
                      <p>
                        O Ghost já detectou a ROM de{' '}
                        <b>{item.game || item.name}</b> no seu sistema:
                      </p>
                      <p className="recompConfirmFile">
                        {fileName(item.rom.path)}
                        <em>
                          {item.rom.warning ||
                            (item.rom.unverified
                              ? 'achada pelo nome, mas não confere com a ROM do RecompLauncher'
                              : ROM_METHOD[item.rom.method])}
                        </em>
                      </p>
                      {isIncompatible &&
                        (compat.description || compat.details.length > 0) && (
                          <p className="recompConfirmFile">
                            <b>ROM compatível:</b>{' '}
                            {compat.description || compat.details.join(' · ')}
                            {compat.description &&
                              compat.details.length > 0 && (
                                <em>{compat.details.join(' · ')}</em>
                              )}
                          </p>
                        )}
                      <p>
                        {isIncompatible
                          ? 'Esta ROM não conferiu com a esperada pelo projeto. Se quiser, escolha abaixo a ROM compatível indicada acima.'
                          : 'Não é recomendado trocar a ROM, a não ser que você seja um usuário experiente: uma ROM de outra versão ou região pode fazer o recomp não abrir.'}
                      </p>
                    </>
                  )
                })()
              : (() => {
                  const compat = buildCompatibleRomInfo(item)
                  return (
                    <>
                      <p>
                        A ROM de <b>{item.game || item.name}</b> ainda não foi
                        encontrada na sua pasta de ROMs. Sem ela o recomp não
                        abre.
                      </p>
                      <p>
                        Recomendamos baixar a ROM do seu jogo original e
                        colocá-la na pasta de ROMs antes de instalar: o Ghost
                        reconhece e prepara sozinho.
                      </p>
                      {(compat.description || compat.details.length > 0) && (
                        <p className="recompConfirmFile">
                          <b>ROM compatível:</b>{' '}
                          {compat.description || compat.details.join(' · ')}
                          {compat.description && compat.details.length > 0 && (
                            <em>{compat.details.join(' · ')}</em>
                          )}
                        </p>
                      )}
                    </>
                  )
                })()}
          </DialogContent>
          <DialogFooter>
            {confirm === 'rom' ? (
              <>
                <button
                  type="button"
                  className="recompPrimaryBtn"
                  onClick={() => setConfirm(undefined)}
                >
                  Manter a ROM detectada
                </button>
                <button
                  type="button"
                  className="recompGhostBtn"
                  onClick={() => {
                    setConfirm(undefined)
                    onAction('rom', item.id)
                  }}
                >
                  Escolher outra mesmo assim
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="recompPrimaryBtn"
                  onClick={() => {
                    setConfirm(undefined)
                    onAction('rom', item.id)
                  }}
                >
                  <FontAwesomeIcon icon={faFolderOpen} /> Já tenho: escolher a
                  ROM
                </button>
                <button
                  type="button"
                  className="recompGhostBtn"
                  onClick={() => {
                    setConfirm(undefined)
                    onAction('install', item.id)
                  }}
                >
                  Instalar mesmo assim
                </button>
              </>
            )}
          </DialogFooter>
        </Dialog>
      )}
      {showStatus && running && (
        <div className="recompProgress">
          <div className="recompProgressBar">
            <div
              style={{ width: `${percent ?? 8}%` }}
              className={percent === undefined ? 'indeterminate' : ''}
            />
          </div>
          <span>
            {job.status === 'queued' && job.position
              ? `Na fila: ${job.position}º (instala quando os anteriores terminarem)`
              : job.message || job.status}
            {job.status === 'downloading' &&
              job.total > 0 &&
              ` · ${formatBytes(job.bytes)} de ${formatBytes(job.total)}`}
          </span>
        </div>
      )}
      {showStatus && job?.status === 'error' && (
        <div
          className="recompError small"
          onClick={() => onAction('dismiss', item.id)}
          title="Clique para fechar"
        >
          {job.error}
        </div>
      )}
      {showStatus && job?.status === 'done' && job.message && (
        <div
          className="recompDone"
          onClick={() => onAction('dismiss', item.id)}
          title="Clique para fechar"
        >
          {job.message}
        </div>
      )}
      {showStatus && !item.supported && (
        <div className="recompUnsupported">{item.unsupportedReason}</div>
      )}

      {showButtons && (
        <div className="recompActions">
          {running ? (
            <button
              type="button"
              className="recompGhostBtn"
              onClick={() => onAction('cancel', item.id)}
            >
              <FontAwesomeIcon icon={faTimes} /> Cancelar
            </button>
          ) : !installed ? (
            <button
              type="button"
              className="recompPrimaryBtn"
              disabled={!item.supported || busy}
              onClick={install}
            >
              <FontAwesomeIcon icon={faDownload} /> Instalar
            </button>
          ) : updateAvailable ? (
            <button
              type="button"
              className="recompPrimaryBtn"
              disabled={busy}
              onClick={() => onAction('install', item.id)}
            >
              <FontAwesomeIcon icon={faSyncAlt} /> Atualizar
            </button>
          ) : needsPrepare ? (
            <button
              type="button"
              className="recompPrimaryBtn"
              disabled={busy || !item.rom}
              onClick={() => onAction('reapply', item.id)}
            >
              <FontAwesomeIcon icon={faWrench} /> Preparar
            </button>
          ) : (
            <span className="recompReady">
              <FontAwesomeIcon icon={faCheckCircle} /> Na Biblioteca
            </span>
          )}
          {!running && item.supported && (!installed || updateAvailable) && (
            <button
              type="button"
              className={`recompIconBtn${inManualQueue ? ' activeManual' : ''}`}
              title={
                inManualQueue
                  ? 'Na fila manual em Downloads (Baixando agora) · clique para remover'
                  : 'Adicionar à fila manual em Downloads (aguardar ROM compatível sem baixar agora)'
              }
              aria-label={
                inManualQueue
                  ? `Remover ${item.game || item.name} da fila manual`
                  : `Adicionar ${item.game || item.name} à fila manual em Downloads`
              }
              disabled={busy}
              onClick={() =>
                onAction(
                  inManualQueue ? 'removeManual' : 'queueManual',
                  item.id
                )
              }
            >
              <FontAwesomeIcon icon={inManualQueue ? faCheckCircle : faClock} />
            </button>
          )}
          <button
            type="button"
            className="recompIconBtn"
            title={
              item.rom
                ? 'Escolher a ROM manualmente (a ROM já foi detectada)'
                : 'Escolher a ROM manualmente'
            }
            disabled={!!running}
            onClick={chooseRom}
          >
            <FontAwesomeIcon icon={faFolderOpen} />
          </button>
          <button
            type="button"
            className="recompIconBtn"
            title={`Abrir ${item.repo} no ${item.hostName || 'GitHub'}`}
            onClick={() =>
              window.api.openExternalUrl(
                item.repoUrl || `https://github.com/${item.repo}`
              )
            }
          >
            <FontAwesomeIcon
              icon={
                item.host === 'gitlab'
                  ? faGitlab
                  : item.host === 'forgejo'
                    ? faCodeBranch
                    : faGithub
              }
            />
          </button>
          {installed && !running && (
            <button
              type="button"
              className="recompIconBtn danger"
              title="Desinstalar"
              onClick={() => onAction('uninstall', item.id)}
            >
              <FontAwesomeIcon icon={faTrashAlt} />
            </button>
          )}
        </div>
      )}
    </>
  )
}

function RecompCard({
  item,
  state,
  busy,
  onAction,
  onOpen
}: {
  item: RecompListItem
  state: RecompState
  busy: boolean
  onAction: (action: RecompAction, id: string) => void
  onOpen?: (id: string) => void
}) {
  const installed = state.installed[item.id] || item.installed
  const updateAvailable = Boolean(
    installed && item.tag && installed.tag !== item.tag
  )

  return (
    <article
      className={`recompCard${installed ? ' installed' : ''}${!item.supported ? ' unsupported' : ''}`}
    >
      <div
        className="recompCover clickable"
        onClick={() => onOpen?.(item.id)}
        title="Ver detalhes, avaliações e versões"
      >
        <img
          src={item.cover || item.hero || fallbackImage}
          alt={item.name}
          loading="lazy"
          onError={(event) => {
            event.currentTarget.src = fallbackImage
          }}
        />
        <span className="recompOrigin">{item.originName}</span>
        <ScanBadge scan={item.scan} className="onCover" />
        {/* Ordem na fila de instalação (1 = instalando agora): fica no canto superior direito. */}
        {state.jobs[item.id]?.position ? (
          <QueueBadge position={state.jobs[item.id].position!} />
        ) : (
          installed && (
            <span className="recompInstalledBadge">
              {updateAvailable ? 'Atualização' : 'Instalado'}
            </span>
          )
        )}
      </div>
      <div className="recompBody">
        {/* Nome do jogo em destaque; o nome do projeto recomp vem embaixo, menor. */}
        <h3
          title={item.game || item.name}
          className="clickable"
          onClick={() => onOpen?.(item.id)}
        >
          <AutoScroll>{item.game || item.name}</AutoScroll>
        </h3>
        {item.game && (
          <div className="recompGame" title={item.name}>
            <AutoScroll>{item.name}</AutoScroll>
          </div>
        )}
        <div className="recompMeta">
          <span>v{item.version}</span>
          {item.size && <span>{item.size}</span>}
          {installed && installed.tag !== item.tag && (
            <span className="warn">instalado {installed.tag}</span>
          )}
        </div>
        <RomLine item={item} onClear={() => onAction('clearRom', item.id)} />

        <RecompActions
          item={item}
          state={state}
          busy={busy}
          onAction={onAction}
        />
      </div>
    </article>
  )
}

export default function RecompPanel({
  query,
  installId,
  onOpen
}: {
  query: string
  installId?: string
  /** Clique na capa ou no nome: abre a janela de detalhes do recomp (avaliações, versões, ficha). */
  onOpen?: (item: RecompListItem) => void
}) {
  const [state, setState] = useState<RecompState>()
  const [editingSettings, setEditingSettings] = useState(false)
  const [pendingInstall, setPendingInstall] = useState('')
  const [items, setItems] = useState<RecompListItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [origin, setOrigin] = useState('')
  const [onlyWithRom, setOnlyWithRom] = useState(false)
  const [onlyInstalled, setOnlyInstalled] = useState(false)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [debounced, setDebounced] = useState(query)
  const request = useRef(0)
  const finishedJobs = useRef('')

  // Instalar pedido fora daqui (detalhes do jogo na busca) antes das pastas: abre o setup e instala ao salvar.
  useEffect(() => {
    if (!installId) return
    setPendingInstall(installId)
    setEditingSettings(true)
  }, [installId])

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 300)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    void window.api.recompGetState().then(setState)
    return window.api.onRecompUpdated((_event, next) => setState(next))
  }, [])

  const hasState = Boolean(state)
  const load = useCallback(
    async (nextPage: number, append: boolean) => {
      const id = ++request.current
      setLoading(true)
      try {
        const result = await window.api.recompList({
          query: debounced,
          origin: origin || undefined,
          onlyWithRom,
          onlyInstalled,
          page: nextPage,
          pageSize: PAGE_SIZE
        })
        if (id !== request.current) return
        setItems((previous) =>
          append ? [...previous, ...result.items] : result.items
        )
        setTotal(result.total)
        setPage(nextPage)
        setNotice('')
      } catch (err) {
        if (id === request.current) setNotice(errorText(err))
      } finally {
        if (id === request.current) setLoading(false)
      }
    },
    [debounced, origin, onlyWithRom, onlyInstalled]
  )

  useEffect(() => {
    if (hasState) void load(1, false)
  }, [hasState, load])

  // Recarrega a lista quando uma instalação termina (ROM, versão e botões mudam).
  useEffect(() => {
    if (!state) return
    const key =
      Object.values(state.jobs)
        .filter((job) => job.status === 'done' || job.status === 'error')
        .map((job) => `${job.id}:${job.status}`)
        .sort()
        .join('|') +
      `#${Object.keys(state.installed).length}#${state.catalogCheckedAt || ''}`
    if (finishedJobs.current && finishedJobs.current !== key)
      void load(1, false)
    finishedJobs.current = key
  }, [state, load])

  const run = async (task: () => Promise<RecompState | void>) => {
    setBusy(true)
    setNotice('')
    try {
      const next = await task()
      if (next) setState(next)
    } catch (err) {
      setNotice(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const onAction = (action: RecompAction, id: string) => {
    void run(async () => {
      switch (action) {
        case 'install':
          // Primeira instalação: abre o setup de pastas e instala logo depois de salvar.
          if (!state?.configured) {
            setPendingInstall(id)
            setEditingSettings(true)
            return
          }
          return window.api.recompInstall(id)
        case 'queueManual': {
          const next = await window.api.recompQueueManual(id)
          setNotice(
            'Adicionado à fila manual em Downloads (Baixando agora). Quando a ROM compatível estiver pronta, confirme em Downloads para iniciar.'
          )
          return next
        }
        case 'removeManual':
          return window.api.recompRemoveManual(id)
        case 'reapply':
          return window.api.recompReapply(id)
        case 'uninstall': {
          const next = await window.api.recompUninstall(id)
          void load(1, false)
          return next
        }
        case 'rom': {
          const next = await window.api.recompSetRom(id)
          void load(1, false)
          return next
        }
        case 'clearRom': {
          const next = await window.api.recompClearRom(id)
          void load(1, false)
          return next
        }
        case 'cancel':
          return window.api.recompCancel(id)
        case 'dismiss':
          return window.api.recompDismissJob(id)
      }
    })
  }

  const activeJobs = useMemo(
    () =>
      Object.values(state?.jobs || {}).filter(
        (job) => !['done', 'error'].includes(job.status)
      ),
    [state]
  )

  if (!state)
    return (
      <div className="recompLoading">
        <FontAwesomeIcon icon={faSpinner} spin /> Carregando o Recomp…
      </div>
    )

  if (editingSettings)
    return (
      <SetupView
        state={state}
        onDone={(next) => {
          setState(next)
          setEditingSettings(false)
          const id = pendingInstall
          setPendingInstall('')
          if (id) void run(() => window.api.recompInstall(id))
        }}
        onCancel={() => {
          setPendingInstall('')
          setEditingSettings(false)
        }}
      />
    )

  const installedCount = Object.keys(state.installed).length

  return (
    <section className="recompPanel">
      <div className="recompToolbar">
        <div className="recompInfo">
          <strong>Recomp</strong>
          <span>
            {total} recomp(s)
            {state.catalogCheckedAt &&
              ` · catálogo de ${formatDate(state.catalogCheckedAt)}`}
            {installedCount > 0 && ` · ${installedCount} instalado(s)`}
            {state.settings.autoUpdate
              ? ' · atualização automática ligada'
              : ' · atualização automática desligada'}
          </span>
        </div>
        <div className="recompToolbarActions">
          <button
            type="button"
            className="recompGhostBtn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const next = await window.api.recompRescanRoms()
                await load(1, false)
                return next
              })
            }
            title="Ler a pasta de ROMs de novo"
          >
            <FontAwesomeIcon icon={faSearch} /> Procurar ROMs
          </button>
          <button
            type="button"
            className="recompGhostBtn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const next = await window.api.recompCheckUpdates()
                await load(1, false)
                return next
              })
            }
            title="Baixar o catálogo de novo. As versões novas só são instaladas sozinhas com a atualização automática ligada; sem ela, aparecem como update na Biblioteca."
          >
            <FontAwesomeIcon icon={faSyncAlt} spin={busy} /> Atualizar catálogo
          </button>
          <button
            type="button"
            className={state.configured ? 'recompGhostBtn' : 'recompPrimaryBtn'}
            onClick={() => setEditingSettings(true)}
            title="Pastas e atualização automática"
          >
            <FontAwesomeIcon icon={faCog} />{' '}
            {state.configured ? 'Pastas' : 'Configurar pastas'}
          </button>
        </div>
      </div>

      <div className="recompFilters">
        <select
          value={origin}
          onChange={(event) => setOrigin(event.target.value)}
        >
          <option value="">Todos os consoles</option>
          {state.origins.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} ({item.count})
            </option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={onlyWithRom}
            onChange={(event) => setOnlyWithRom(event.target.checked)}
          />{' '}
          Só com ROM encontrada
        </label>
        <label>
          <input
            type="checkbox"
            checked={onlyInstalled}
            onChange={(event) => setOnlyInstalled(event.target.checked)}
          />{' '}
          Só instalados
        </label>
        {activeJobs.length > 0 && (
          <span className="recompJobsBadge">
            <FontAwesomeIcon icon={faSpinner} spin /> {activeJobs.length} em
            andamento
          </span>
        )}
      </div>

      {state.catalogError && (
        <div className="recompError">
          Não foi possível atualizar o catálogo: {state.catalogError}
        </div>
      )}
      {state.catalogWarning && (
        <div className="recompError">{state.catalogWarning}</div>
      )}
      {notice && <div className="recompError">{notice}</div>}

      {loading && !items.length ? (
        <div className="recompLoading">
          <FontAwesomeIcon icon={faSpinner} spin /> Lendo o catálogo e a sua
          pasta de ROMs…
        </div>
      ) : !items.length ? (
        <div className="recompEmpty">
          Nenhum recomp encontrado com esses filtros.
        </div>
      ) : (
        <div className="recompGrid">
          {items.map((item) => (
            <RecompCard
              key={item.id}
              item={item}
              state={state}
              busy={busy}
              onAction={onAction}
              onOpen={onOpen ? () => onOpen(item) : undefined}
            />
          ))}
        </div>
      )}

      {items.length < total && (
        <div className="recompMore">
          <button
            type="button"
            className="recompGhostBtn"
            disabled={loading}
            onClick={() => void load(page + 1, true)}
          >
            {loading ? <FontAwesomeIcon icon={faSpinner} spin /> : null}{' '}
            Carregar mais ({total - items.length})
          </button>
        </div>
      )}

      <p className="recompCredit">
        Catálogo:{' '}
        <a
          href="#"
          onClick={(event) => {
            event.preventDefault()
            window.api.openExternalUrl(
              'https://github.com/elripalda/RecompLauncher'
            )
          }}
        >
          RecompLauncher
        </a>{' '}
        (GPL-3.0). Cada recomp é baixado do site do seu desenvolvedor (GitHub,
        GitLab ou Forgejo), como no RecompLauncher.
      </p>
    </section>
  )
}
