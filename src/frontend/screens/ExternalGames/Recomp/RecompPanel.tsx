import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  recompProgressInfo,
  recompStepLabel
} from 'frontend/helpers/recompProgress'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faListUl,
  faCheckCircle,
  faClock,
  faCog,
  faDownload,
  faExclamationTriangle,
  faFileImport,
  faFolderOpen,
  faRedo,
  faSearch,
  faShieldAlt,
  faSpinner,
  faSyncAlt,
  faTimes,
  faTrashAlt,
  faWrench
} from '@fortawesome/free-solid-svg-icons'
import type {
  RecompContentPreview,
  RecompListItem,
  RecompState,
  RecompSwitchFilesStatus
} from 'common/types/recomp'
import fallbackImage from 'frontend/assets/heroic_card.jpg'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader
} from 'frontend/components/UI/Dialog'
import AutoScroll from './AutoScroll'
import GitPlatformIcon, { resolveGitPlatform } from './GitPlatformIcon'
import RecompLogo from './RecompLogo'
import { buildCompatibleRomInfo } from './romCompatibility'
import './recomp.css'
import { recompProjectFlag } from './projectStatus'
import { NotesWindow, WarningSign } from './NotesWindow'
import { resolveRecompOriginName } from './RecompPlatformLogo'

const PAGE_SIZE = 60

const ROM_METHOD: Record<string, string> = {
  dump: 'dump conhecido',
  header: 'ID do cabeçalho',
  name: 'pelo nome',
  manual: 'escolhida por você'
}

const fileName = (path?: string) => (path ? path.split(/[\\/]/).pop() : '')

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
  const [dlssAuto, setDlssAuto] = useState(state.settings.dlssAuto !== false)
  const [ps4Modules, setPs4Modules] = useState(state.settings.ps4Modules || '')
  const [prodKeys, setProdKeys] = useState(state.settings.prodKeys || '')
  const [switchFirmware, setSwitchFirmware] = useState(
    state.settings.switchFirmware || ''
  )
  const [switchStatus, setSwitchStatus] = useState<RecompSwitchFilesStatus>()
  const [saving, setSaving] = useState(false)
  const [rescanning, setRescanning] = useState(false)
  const [error, setError] = useState('')

  // O que o Ghost vai usar de chaves e firmware (o escolhido ou o achado nos emuladores), refeito ao editar.
  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => {
      window.api
        .recompSwitchFilesStatus({ prodKeys, switchFirmware, romsDirectory })
        .then((status) => alive && setSwitchStatus(status))
        .catch(() => undefined)
    }, 300)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [prodKeys, switchFirmware, romsDirectory])

  const pick = async (
    kind: 'install' | 'roms' | 'keys' | 'firmware' | 'ps4modules'
  ) => {
    // Abre o seletor no caminho que já está no campo (digitado ou salvo).
    const current = {
      install: installDirectory,
      roms: romsDirectory,
      keys: prodKeys,
      firmware: switchFirmware,
      ps4modules: ps4Modules
    }[kind]
    const folder = await window.api.recompPickFolder(kind, current)
    if (!folder) return
    if (kind === 'install') setInstallDirectory(folder)
    else if (kind === 'roms') setRomsDirectory(folder)
    else if (kind === 'keys') setProdKeys(folder)
    else if (kind === 'ps4modules') setPs4Modules(folder)
    else setSwitchFirmware(folder)
  }

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      onDone(
        await window.api.recompSaveSettings({
          installDirectory,
          romsDirectory,
          autoUpdate,
          prodKeys,
          switchFirmware,
          dlssAuto,
          ps4Modules: ps4Modules.trim() || undefined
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
          <button
            type="button"
            disabled={rescanning || !state.settings.romsDirectory}
            title="O Ghost já acompanha a pasta sozinho; use se uma ROM nova não apareceu"
            onClick={() => {
              setRescanning(true)
              void window.api
                .recompRescanRoms()
                .finally(() => setRescanning(false))
            }}
          >
            <FontAwesomeIcon icon={faSearch} spin={rescanning} /> Ler de novo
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

      <div className="recompSetupField">
        <span className="recompSetupLabel">
          3. Chaves do Switch (prod.keys) <em>opcional</em>
        </span>
        <div className="recompSetupRow">
          <input
            value={prodKeys}
            onChange={(event) => setProdKeys(event.target.value)}
            placeholder={
              switchStatus?.keysSource === 'detected'
                ? `Automático: ${switchStatus.keys}`
                : 'Ex.: C:\\Users\\você\\AppData\\Roaming\\citron\\keys\\prod.keys'
            }
            spellCheck={false}
          />
          <button type="button" onClick={() => void pick('keys')}>
            <FontAwesomeIcon icon={faFolderOpen} /> Escolher
          </button>
        </div>
        <SwitchFileStatus
          found={switchStatus?.keys}
          source={switchStatus?.keysSource}
          invalid={switchStatus?.keysInvalid}
          invalidText="Este arquivo não tem as chaves (header_key). Escolha o prod.keys do seu console."
          missingText="Não achei o prod.keys nos emuladores (Ryujinx, yuzu, Citron, Sudachi, Eden...) nem no RetroBat. Escolha o arquivo aqui."
        />
      </div>

      <div className="recompSetupField">
        <span className="recompSetupLabel">
          4. Firmware do Switch <em>opcional</em>
        </span>
        <div className="recompSetupRow">
          <input
            value={switchFirmware}
            onChange={(event) => setSwitchFirmware(event.target.value)}
            placeholder={
              switchStatus?.firmwareSource === 'detected'
                ? `Automático: ${switchStatus.firmware}`
                : 'Ex.: ...\\citron\\nand\\system\\Contents\\registered'
            }
            spellCheck={false}
          />
          <button type="button" onClick={() => void pick('firmware')}>
            <FontAwesomeIcon icon={faFolderOpen} /> Escolher
          </button>
        </div>
        <SwitchFileStatus
          found={
            switchStatus?.firmware &&
            `${switchStatus.firmware} (${switchStatus.firmwareFiles || 0} arquivos .nca)`
          }
          source={switchStatus?.firmwareSource}
          invalid={switchStatus?.firmwareInvalid}
          invalidText="Esta pasta não tem os arquivos .nca do firmware. Escolha a pasta registered."
          missingText="Não achei firmware nos emuladores nem no RetroBat. Alguns recomps (ex.: SMM2 DX) precisam dele: escolha a pasta aqui."
        />
      </div>

      <div className="recompSetupField">
        <span className="recompSetupLabel">
          5. Módulos do sistema do PS4 (sys_modules) <em>opcional</em>
        </span>
        <div className="recompSetupRow">
          <input
            value={ps4Modules}
            onChange={(event) => setPs4Modules(event.target.value)}
            placeholder="Vazio: o Ghost procura no shadPS4 (ex.: ...\\shadps4\\user\\sys_modules)"
            spellCheck={false}
          />
          <button type="button" onClick={() => void pick('ps4modules')}>
            <FontAwesomeIcon icon={faFolderOpen} /> Escolher
          </button>
        </div>
      </div>

      <label className="recompSetupCheck">
        <input
          type="checkbox"
          checked={autoUpdate}
          onChange={(event) => setAutoUpdate(event.target.checked)}
        />
        Atualizar os recomps instalados automaticamente quando sair versão nova
      </label>

      <label className="recompSetupCheck">
        <input
          type="checkbox"
          checked={dlssAuto}
          onChange={(event) => setDlssAuto(event.target.checked)}
        />
        <span>
          Instalar o NVIDIA DLSS nos recomps que usam (placa RTX), do GitHub
          oficial da NVIDIA (
          <a
            href="#"
            onClick={(event) => {
              event.preventDefault()
              window.api.openExternalUrl(
                'https://github.com/NVIDIA/DLSS/blob/main/LICENSE.txt'
              )
            }}
          >
            licença NVIDIA RTX SDKs
          </a>
          )
        </span>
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

/** Linha de status das chaves/firmware: o que será usado, de onde veio, ou o que falta. */
function SwitchFileStatus({
  found,
  source,
  invalid,
  invalidText,
  missingText
}: {
  found?: string | false
  source?: RecompSwitchFilesStatus['keysSource']
  invalid?: boolean
  invalidText: string
  missingText: string
}) {
  if (!source) return <small>Procurando…</small>
  return (
    <small
      className={`recompSetupStatus ${found && !invalid ? 'isOk' : 'isMissing'}`}
    >
      <FontAwesomeIcon
        icon={found && !invalid ? faCheckCircle : faExclamationTriangle}
      />{' '}
      {invalid && `${invalidText} `}
      {found
        ? `${source === 'chosen' ? 'Usando o escolhido' : invalid ? 'Por enquanto, usando o achado automaticamente' : 'Achado automaticamente'}: ${found}`
        : missingText}
      {found && source === 'detected' && !invalid
        ? ' (deixe vazio para manter assim)'
        : ''}
    </small>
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

/** Se a linha da ROM tem um texto de dica (o que o recomp aceita / qual ROM é a compatível). */
export function romLineHasHint(item: RecompListItem): boolean {
  if (item.romHow === 'none') return false
  const compatible = buildCompatibleRomInfo(item)
  const info = Boolean(compatible.description || compatible.details.length)
  if (!item.rom) return info
  return info && Boolean(item.rom.unverified || item.rom.warning)
}

/** O card tem mensagens (e se alguma é um aviso importante): usado no botão de mensagens e na tag "!" da capa. */
export function recompCardNotes(
  item: RecompListItem,
  state: RecompState
): { has: boolean; alert: boolean } {
  const job = state.jobs[item.id]
  const installed = state.installed[item.id] || item.installed
  const updateAvailable = Boolean(
    installed && item.tag && installed.tag !== item.tag
  )
  const manualValues = state.settings.manualInputs?.[item.id] || {}
  const missingInputs = (item.manualInputs || []).filter(
    (input) => !input.optional && !manualValues[input.id]
  )
  // Pede ação do usuário: erro, não dá para instalar, faltam arquivos extras, ROM que não confere ou
  // recomp instalado que ainda não foi preparado.
  const alert =
    job?.status === 'error' ||
    !item.supported ||
    (missingInputs.length > 0 && (!installed || updateAvailable)) ||
    Boolean(item.rom && (item.rom.warning || item.rom.unverified)) ||
    Boolean(installed && item.prepare && installed.prepared === false)
  const has =
    alert ||
    romLineHasHint(item) ||
    (job?.status === 'done' && Boolean(job.message))
  return { has, alert }
}

/** A dica da ROM em texto corrido, para o painel de mensagens do card. */
export function romHintText(item: RecompListItem): string {
  const compatible = buildCompatibleRomInfo(item)
  const text =
    compatible.plainText ||
    [compatible.description, ...compatible.details].filter(Boolean).join(' · ')
  return item.rom
    ? `ROM compatível: ${text}`
    : `Aceita: ${text}. Coloque na sua pasta de ROMs: o Ghost reconhece e prepara sozinho.`
}

export function RomLine({
  item,
  onClear,
  hideHint
}: {
  item: RecompListItem
  onClear?: () => void
  /** Card da busca: a dica longa fica atrás do botão de mensagens. */
  hideHint?: boolean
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
        {!hideHint && isIncompatible && hasCompatInfo && (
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
      {!hideHint &&
        (compatible.description || compatible.details.length > 0) && (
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

/** Rótulo curto do botão Instalar quando o recomp não pode ser instalado (o motivo completo fica na dica e no aviso). */
export function recompUnavailableLabel(reason?: string): string {
  const text = reason || ''
  if (/suspeito/i.test(text)) return 'Arquivo suspeito'
  if (/em breve|não lançado/i.test(text)) return 'Ainda não lançado'
  if (/código-fonte/i.test(text)) return 'Só código-fonte'
  if (/não é um jogo/i.test(text)) return 'Não é um jogo'
  if (/sem versão para windows/i.test(text)) return 'Sem versão Windows'
  if (/instalador/i.test(text)) return 'Use o instalador'
  if (/release/i.test(text)) return 'Sem release'
  if (/formato/i.test(text)) return 'Formato não suportado'
  return 'Indisponível'
}

export type RecompAction =
  | 'install'
  | 'queueManual'
  | 'removeManual'
  | 'reapply'
  | 'uninstall'
  | 'reinstall'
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

/** As indicações que o RecompLauncher mostra no card: projeto encerrado, pacote multi-jogos e configuração. */
function RecompFlags({ item }: { item: RecompListItem }) {
  const flags: Array<{ text: string; tone: string; title?: string }> = []
  const project = recompProjectFlag(item)
  if (project) flags.push(project)
  if (item.packageName)
    flags.push({
      text: `Faz parte de ${item.packageName}${item.packageGameCount ? ` · ${item.packageGameCount} jogos` : ''}`,
      tone: 'info'
    })
  if (item.easySetup)
    flags.push({
      text: 'Configuração fácil',
      tone: 'ok',
      title: 'O launcher do projeto prepara o jogo para você.'
    })
  else if (item.setupRequired)
    flags.push({
      text: 'Configuração necessária',
      tone: 'warn',
      title:
        'O jogo precisa de passos manuais antes de jogar (veja os detalhes).'
    })
  if (!flags.length) return null
  return (
    <div className="recompFlags">
      {flags.map((flag) => (
        <span
          key={flag.text}
          className={`recompFlag ${flag.tone}`}
          title={flag.title}
        >
          {flag.text}
        </span>
      ))}
    </div>
  )
}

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
  part = 'all',
  notes,
  onInstall,
  sameConsoleInstalled
}: {
  item: RecompListItem
  state: RecompState
  busy: boolean
  /**
   * Outros projetos do mesmo jogo e do mesmo console já instalados (ex.: dois recomps de BotW de Switch). Ao
   * instalar este, o Ghost pergunta se migra (substitui o antigo) ou se mantém os dois.
   */
  sameConsoleInstalled?: Array<{ id: string; name: string; version?: string }>
  onAction: (action: RecompAction, id: string) => void
  /** 'status': só progresso e mensagens; 'buttons': só os botões (linha de versão nos detalhes). */
  part?: 'all' | 'status' | 'buttons'
  /** Troca o "Instalar" do card: em vez de instalar direto, abre os detalhes do jogo (fontes, versões e pasta). */
  onInstall?: () => void
  /**
   * Card da busca: os avisos longos (erro, aviso de ROM, arquivos extras…) ficam fechados atrás de um botão de
   * mensagens; `extra` diz se há outra mensagem fora daqui (a dica da ROM) que o mesmo botão abre.
   */
  notes?: {
    /** Elemento que abriu a janela de mensagens (botão ou placa); `null` = fechada. */
    anchor: HTMLElement | null
    setAnchor: (anchor: HTMLElement | null) => void
    extra: boolean
    hint?: string
  }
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
  const [confirm, setConfirm] = useState<
    | 'rom'
    | 'install'
    | 'inputs'
    | 'content'
    | 'migrate'
    | 'uninstall'
    | 'reinstall'
  >()
  // Projeto (mesmo console) que esta instalação substitui, escolhido na pergunta "Migrar ou manter os dois".
  const migrateFrom = useRef<string>()
  const [migrateError, setMigrateError] = useState('')
  /** Último passo da instalação: instala, ou migra se o usuário escolheu substituir o outro projeto. */
  const startInstall = () => {
    const from = migrateFrom.current
    migrateFrom.current = undefined
    if (!from) return onAction('install', item.id)
    setMigrateError('')
    window.api.recompMigrate(item.id, from).catch((error: unknown) => {
      setMigrateError(error instanceof Error ? error.message : String(error))
    })
  }
  // Atualização/DLC/addon que o recomp aceita e não está na pasta de ROMs (pergunta antes de instalar).
  const [contentMissing, setContentMissing] = useState<RecompContentPreview>()
  // Retorno na hora do clique em Instalar: botão travado com "Iniciando…" enquanto o Ghost confere a pasta de ROMs.
  const [starting, setStarting] = useState(false)
  const needsRom = item.romHow !== 'none'
  const chooseRom = () =>
    item.rom && item.rom.method !== 'manual'
      ? setConfirm('rom')
      : onAction('rom', item.id)
  // Arquivos extras que o recomp pede além da ROM (módulos do PS4, disco 2...): o usuário escolhe aqui.
  const manualInputs = item.manualInputs || []
  const manualValues = state.settings.manualInputs?.[item.id] || {}
  const missingInputs = manualInputs.filter(
    (input) => !input.optional && !manualValues[input.id]
  )
  const [inputError, setInputError] = useState('')
  const pickInput = async (inputId: string, pick?: 'file' | 'folder') => {
    setInputError('')
    try {
      await window.api.recompSetInput(item.id, inputId, { pick })
    } catch (error) {
      setInputError(error instanceof Error ? error.message : String(error))
    }
  }
  const clearInput = async (inputId: string) => {
    setInputError('')
    try {
      await window.api.recompSetInput(item.id, inputId, { path: null })
    } catch (error) {
      setInputError(error instanceof Error ? error.message : String(error))
    }
  }
  /**
   * Instala depois de conferir o conteúdo extra: faltando atualização, DLC ou addon, pergunta se continua sem
   * ou se o usuário vai providenciar, com o nome de cada item. Atualizar uma versão instalada não pergunta.
   */
  // Regra do Anderson: clicou em Instalar, o card aparece em Downloads na hora. A conferência de
  // atualização/DLC roda depois, com o recomp já na fila; se faltar algo, o aviso pergunta se continua.
  const installChecked = async () => {
    if (installed) return onAction('install', item.id)
    if (starting) return
    setStarting(true)
    startInstall()
    const preview = await window.api
      .recompContentPreview(item.id)
      .catch(() => undefined)
      .finally(() => setStarting(false))
    if (preview?.items.length) {
      setContentMissing(preview)
      setConfirm('content')
    }
  }
  const installAfterInputs = () =>
    needsRom && !item.rom ? setConfirm('install') : void installChecked()
  const continueInstall = () =>
    missingInputs.length ? setConfirm('inputs') : installAfterInputs()
  const install = () => {
    if (onInstall) return onInstall()
    migrateFrom.current = undefined
    // Já há outro projeto deste jogo para o mesmo console: migrar para este ou manter os dois.
    if (!installed && sameConsoleInstalled?.length) return setConfirm('migrate')
    continueInstall()
  }
  const unavailableReason = item.supported
    ? undefined
    : item.unsupportedReason || 'Este recomp ainda não pode ser instalado.'
  // Erro, aviso de não instalável, arquivos extras e a mensagem de concluído.
  const messages = (
    <>
      {notes && needsPrepare && !running && (
        <div className="recompUnsupported">
          Instalado, mas falta preparar o jogo com a sua ROM: clique em
          Preparar.
        </div>
      )}
      {job?.status === 'error' && (
        <div
          className="recompError small"
          onClick={() => onAction('dismiss', item.id)}
          title="Clique para fechar"
        >
          {job.error}
        </div>
      )}
      {job?.status === 'done' && job.message && (
        <div
          className="recompDone"
          onClick={() => onAction('dismiss', item.id)}
          title="Clique para fechar"
        >
          {job.message}
        </div>
      )}
      {!item.supported && (
        <div className="recompUnsupported">{item.unsupportedReason}</div>
      )}
      {item.supported &&
        missingInputs.length > 0 &&
        (!installed || updateAvailable) && (
          <div className="recompUnsupported">
            Pede arquivos extras além da ROM:{' '}
            {missingInputs.map((input) => input.label).join('; ')}. O Ghost pede
            cada um ao clicar em Instalar.
          </div>
        )}
    </>
  )

  return (
    <>
      {confirm === 'inputs' && (
        <Dialog
          showCloseButton
          onClose={() => setConfirm(undefined)}
          className="recompConfirmDialog"
        >
          <DialogHeader>
            Arquivos extras de {item.game || item.name}
          </DialogHeader>
          <DialogContent>
            <p>
              Além da ROM, este recomp pede os arquivos abaixo. Escolha cada um
              no seu computador: o Ghost guarda o caminho e entrega ao recomp na
              preparação e ao abrir o jogo.
            </p>
            <div className="recompInputsList">
              {manualInputs.map((input) => {
                const chosen = manualValues[input.id]
                return (
                  <div
                    key={input.id}
                    className={`recompInputRow${chosen ? ' chosen' : ''}`}
                  >
                    <div className="recompInputText">
                      <b>{input.label}</b>
                      <em>
                        {chosen ||
                          (input.optional
                            ? 'Opcional · não escolhido'
                            : 'Obrigatório · não escolhido')}
                      </em>
                    </div>
                    <div className="recompInputButtons">
                      {input.acceptsFile && (
                        <button
                          type="button"
                          className="recompGhostBtn"
                          onClick={() => void pickInput(input.id, 'file')}
                        >
                          <FontAwesomeIcon icon={faFileImport} />{' '}
                          {input.extensions.length
                            ? `Arquivo (${input.extensions.map((ext) => `.${ext}`).join(', ')})`
                            : 'Arquivo'}
                        </button>
                      )}
                      {input.acceptsFolder && (
                        <button
                          type="button"
                          className="recompGhostBtn"
                          onClick={() => void pickInput(input.id, 'folder')}
                        >
                          <FontAwesomeIcon icon={faFolderOpen} /> Pasta
                        </button>
                      )}
                      {chosen && (
                        <button
                          type="button"
                          className="recompIconBtn danger"
                          title="Limpar"
                          aria-label={`Limpar ${input.label}`}
                          onClick={() => void clearInput(input.id)}
                        >
                          <FontAwesomeIcon icon={faTimes} />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            {inputError && <p className="recompError small">{inputError}</p>}
          </DialogContent>
          <DialogFooter>
            <button
              type="button"
              className="recompPrimaryBtn"
              disabled={busy || missingInputs.length > 0}
              title={
                missingInputs.length
                  ? `Falta escolher: ${missingInputs.map((input) => input.label).join('; ')}`
                  : undefined
              }
              onClick={() => {
                setConfirm(undefined)
                if (!installed || updateAvailable) installAfterInputs()
              }}
            >
              <FontAwesomeIcon icon={faDownload} />{' '}
              {!installed || updateAvailable
                ? missingInputs.length
                  ? `Falta escolher ${missingInputs.length}`
                  : 'Instalar'
                : 'Pronto'}
            </button>
            <button
              type="button"
              className="recompGhostBtn"
              onClick={() => setConfirm(undefined)}
            >
              Fechar
            </button>
          </DialogFooter>
        </Dialog>
      )}
      {confirm === 'content' && contentMissing && (
        <Dialog
          showCloseButton
          onClose={() => setConfirm(undefined)}
          className="recompConfirmDialog"
        >
          <DialogHeader>
            Falta conteúdo extra para a instalação completa
          </DialogHeader>
          <DialogContent>
            <p>
              <b>{item.game || item.name}</b> aceita conteúdo que o Ghost não
              encontrou na sua pasta de ROMs
              {contentMissing.romsDirectory
                ? ` (${contentMissing.romsDirectory})`
                : ''}
              :
            </p>
            <ul className="recompContentPreview">
              {contentMissing.items.map((need) => (
                <li key={`${need.kind}-${need.name}`} title={need.detail}>
                  <b>{need.name}</b>
                  <em>
                    {need.kind === 'update'
                      ? ' · atualização'
                      : need.kind === 'dlc'
                        ? ' · DLC'
                        : ' · addon'}
                    {need.optional ? ' · opcional' : ' · obrigatória'}
                    {need.state === 'unchecked'
                      ? ' · o Ghost não consegue conferir sozinho'
                      : ' · não encontrada'}
                    {need.detail ? ` · ${need.detail}` : ''}
                  </em>
                </li>
              ))}
            </ul>
            <p>
              A instalação já está em Downloads. Você pode continuar sem isso (o
              jogo fica incompleto e o Ghost avisa nos detalhes e em Downloads)
              ou cancelar e providenciar os arquivos: coloque-os em qualquer
              lugar da pasta de ROMs e instale de novo, o Ghost acha sozinho.
            </p>
          </DialogContent>
          <DialogFooter>
            <button
              type="button"
              className="recompPrimaryBtn"
              title="Cancela a instalação que já começou e abre a pasta de ROMs"
              onClick={() => {
                setConfirm(undefined)
                onAction('cancel', item.id)
                if (contentMissing.romsDirectory)
                  window.api.openFolder(contentMissing.romsDirectory)
              }}
            >
              <FontAwesomeIcon icon={faFolderOpen} /> Cancelar e providenciar
            </button>
            <button
              type="button"
              className="recompGhostBtn"
              title="Deixa a instalação seguir em Downloads sem esse conteúdo"
              onClick={() => setConfirm(undefined)}
            >
              Continuar sem isso
            </button>
          </DialogFooter>
        </Dialog>
      )}
      {migrateError && (
        <div
          className="recompError small"
          onClick={() => setMigrateError('')}
          title="Clique para fechar"
        >
          {migrateError}
        </div>
      )}
      {confirm === 'migrate' &&
        sameConsoleInstalled &&
        sameConsoleInstalled.length > 0 && (
          <Dialog
            showCloseButton
            onClose={() => setConfirm(undefined)}
            className="recompConfirmDialog"
          >
            <DialogHeader>
              Você já tem outro projeto de {item.game || item.name}
            </DialogHeader>
            <DialogContent>
              <p>
                Já está instalado para o mesmo console (
                {resolveRecompOriginName(item.origin, item.originName)}):
              </p>
              <ul className="recompContentPreview">
                {sameConsoleInstalled.map((other) => (
                  <li key={other.id}>
                    <b>{other.name}</b>
                    {other.version ? <em> · v{other.version}</em> : null}
                  </li>
                ))}
              </ul>
              <p>
                <b>Migrar</b>: instala <b>{item.name}</b> e, só depois que ele
                terminar, remove o projeto antigo (uma cópia dos saves dele fica
                na pasta do novo, em saves-migrados). Se a instalação falhar, o
                antigo continua como está.
              </p>
              <p>
                <b>Manter os dois</b>: instala <b>{item.name}</b> como um card
                separado na Biblioteca e o antigo fica.
              </p>
            </DialogContent>
            <DialogFooter>
              {sameConsoleInstalled.map((other) => (
                <button
                  key={other.id}
                  type="button"
                  className="recompPrimaryBtn"
                  title={`Instalar ${item.name} e remover ${other.name} depois que terminar`}
                  onClick={() => {
                    setConfirm(undefined)
                    migrateFrom.current = other.id
                    continueInstall()
                  }}
                >
                  <FontAwesomeIcon icon={faSyncAlt} />{' '}
                  {sameConsoleInstalled.length > 1
                    ? `Migrar de ${other.name}`
                    : 'Migrar para este projeto'}
                </button>
              ))}
              <button
                type="button"
                className="recompGhostBtn"
                title={`Instalar ${item.name} sem tocar nos projetos já instalados`}
                onClick={() => {
                  setConfirm(undefined)
                  migrateFrom.current = undefined
                  continueInstall()
                }}
              >
                <FontAwesomeIcon icon={faDownload} /> Instalar e manter os dois
              </button>
            </DialogFooter>
          </Dialog>
        )}
      {confirm === 'uninstall' && installed && (
        <Dialog
          showCloseButton
          onClose={() => setConfirm(undefined)}
          className="recompConfirmDialog"
        >
          <DialogHeader>Remover {item.name}?</DialogHeader>
          <DialogContent>
            <p>Esta pasta será apagada:</p>
            <p className="recompConfirmFile">
              {installed.directory}
              <em>inclui os saves guardados dentro dela (recompdata)</em>
            </p>
            <p>
              A sua ROM original não é tocada. Se o recomp só está com problema,
              use <b>Reinstalar</b>: ele refaz a instalação e mantém os saves.
            </p>
          </DialogContent>
          <DialogFooter>
            <button
              type="button"
              className="recompGhostBtn"
              title="Não remover"
              onClick={() => setConfirm(undefined)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="recompPrimaryBtn danger"
              title={`Apagar a pasta de ${item.name} e tirar o jogo da Biblioteca`}
              onClick={() => {
                setConfirm(undefined)
                onAction('uninstall', item.id)
              }}
            >
              <FontAwesomeIcon icon={faTrashAlt} /> Desinstalar
            </button>
          </DialogFooter>
        </Dialog>
      )}
      {confirm === 'reinstall' && installed && (
        <Dialog
          showCloseButton
          onClose={() => setConfirm(undefined)}
          className="recompConfirmDialog"
        >
          <DialogHeader>Reinstalar {item.name}?</DialogHeader>
          <DialogContent>
            <p>
              O Ghost baixa a versão
              {item.version ? ` v${item.version.replace(/^v/i, '')}` : ''} de
              novo e, só depois que o download terminar, troca os arquivos do
              jogo nesta pasta:
            </p>
            <p className="recompConfirmFile">
              {installed.directory}
              <em>
                saves (recompdata e pastas de save) ficam; antes uma cópia vai
                para .ghost-save-backups
              </em>
            </p>
            <p>
              A sua ROM original não é tocada. O jogo é preparado de novo com
              ela. Se o download falhar, nada na pasta é alterado.
            </p>
          </DialogContent>
          <DialogFooter>
            <button
              type="button"
              className="recompGhostBtn"
              title="Não reinstalar"
              onClick={() => setConfirm(undefined)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="recompPrimaryBtn"
              title={`Baixar e instalar ${item.name} de novo, mantendo os saves`}
              onClick={() => {
                setConfirm(undefined)
                onAction('reinstall', item.id)
              }}
            >
              <FontAwesomeIcon icon={faRedo} /> Reinstalar
            </button>
          </DialogFooter>
        </Dialog>
      )}
      {confirm &&
        !['inputs', 'content', 'migrate', 'uninstall', 'reinstall'].includes(
          confirm
        ) && (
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
                            {compat.description &&
                              compat.details.length > 0 && (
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
                      void installChecked()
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
              : job.message || recompStepLabel(job)}
            {job.status !== 'queued' &&
              (() => {
                // Etapa, %, tamanho, velocidade e tempo restante (o backend manda sinal a cada 2 s).
                const info = recompProgressInfo(job)
                return ` · ${[
                  `${info.step}${info.percent !== undefined ? ` ${info.percent}%` : ''}`,
                  info.size,
                  info.speed,
                  info.eta,
                  info.stalled
                ]
                  .filter(Boolean)
                  .join(' · ')}`
              })()}
          </span>
        </div>
      )}
      {showStatus &&
        (notes ? (
          // Card da busca: as mensagens abrem numa janela ao lado do card (o card não muda).
          <NotesWindow
            anchor={notes.anchor}
            cardSelector=".recompCard"
            title={item.game || item.name}
            onClose={() => notes.setAnchor(null)}
          >
            {notes.hint && <div className="recompRomHint">{notes.hint}</div>}
            {messages}
          </NotesWindow>
        ) : (
          messages
        ))}

      {showButtons && (
        <div className="recompActions">
          {running ? (
            <button
              type="button"
              className="recompGhostBtn"
              title={`Cancelar a instalação de ${item.game || item.name}`}
              onClick={() => onAction('cancel', item.id)}
            >
              <FontAwesomeIcon icon={faTimes} /> Cancelar
            </button>
          ) : !installed ? (
            <button
              type="button"
              className={`recompPrimaryBtn${unavailableReason ? ' unavailable' : ''}`}
              disabled={!!unavailableReason || busy || starting}
              aria-busy={starting}
              title={
                unavailableReason
                  ? `Não dá para instalar pelo Ghost: ${unavailableReason}`
                  : missingInputs.length
                    ? `Este recomp pede arquivos extras além da ROM: ${missingInputs.map((input) => input.label).join('; ')}. Clique para escolhê-los e instalar.`
                    : `Instalar ${item.name}${item.version ? ` v${item.version.replace(/^v/i, '')}` : ''}${item.size ? ` (${item.size})` : ''}`
              }
              onClick={install}
            >
              <FontAwesomeIcon
                icon={
                  unavailableReason
                    ? faExclamationTriangle
                    : starting
                      ? faSpinner
                      : faDownload
                }
                spin={starting && !unavailableReason}
              />{' '}
              {unavailableReason
                ? recompUnavailableLabel(unavailableReason)
                : starting
                  ? 'Iniciando…'
                  : 'Instalar'}
            </button>
          ) : updateAvailable ? (
            <button
              type="button"
              className="recompPrimaryBtn"
              title={`Atualizar ${item.name}${installed?.version ? ` da v${installed.version.replace(/^v/i, '')}` : ''}${item.version ? ` para a v${item.version.replace(/^v/i, '')}` : ' para a versão nova'}`}
              aria-label={`Atualizar ${item.name}`}
              disabled={busy}
              onClick={() => onAction('install', item.id)}
            >
              <FontAwesomeIcon icon={faSyncAlt} /> Atualizar
            </button>
          ) : needsPrepare ? (
            <button
              type="button"
              className="recompPrimaryBtn"
              title={
                item.rom
                  ? 'Preparar o jogo com a sua ROM (passo que falta para jogar)'
                  : 'Preparar o jogo: escolha a ROM primeiro'
              }
              aria-label="Preparar o jogo com a ROM"
              disabled={busy || !item.rom}
              onClick={() => onAction('reapply', item.id)}
            >
              <FontAwesomeIcon icon={faWrench} /> Preparar
            </button>
          ) : (
            <span
              className="recompReady"
              title="Instalado: o jogo já está na sua Biblioteca"
            >
              <FontAwesomeIcon icon={faCheckCircle} /> Na Biblioteca
            </span>
          )}
          {!running && (!installed || updateAvailable) && (
            <button
              type="button"
              className={`recompIconBtn${inManualQueue ? ' activeManual' : ''}`}
              title={
                unavailableReason && !inManualQueue && !item.noWindowsBuild
                  ? `Não dá para pôr na fila: ${unavailableReason}`
                  : inManualQueue
                    ? item.noWindowsBuild && !item.supported
                      ? 'Na fila manual em Downloads, aguardando a versão para Windows · clique para remover'
                      : 'Na fila manual em Downloads (Baixando agora) · clique para remover'
                    : item.noWindowsBuild && !item.supported
                      ? 'Pôr na fila manual em Downloads: quando sair a versão para Windows, é só confirmar e instalar'
                      : 'Adicionar à fila manual em Downloads (aguardar ROM compatível sem baixar agora)'
              }
              aria-label={
                inManualQueue
                  ? `Remover ${item.game || item.name} da fila manual`
                  : `Adicionar ${item.game || item.name} à fila manual em Downloads`
              }
              disabled={
                busy ||
                (!!unavailableReason && !inManualQueue && !item.noWindowsBuild)
              }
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
          {manualInputs.length > 0 && (
            <button
              type="button"
              className={`recompIconBtn${missingInputs.length ? ' attention' : ''}`}
              title={
                missingInputs.length
                  ? `Arquivos extras do recomp · falta escolher: ${missingInputs.map((input) => input.label).join('; ')}`
                  : 'Arquivos extras do recomp (todos escolhidos)'
              }
              aria-label="Arquivos extras do recomp"
              disabled={!!running}
              onClick={() => setConfirm('inputs')}
            >
              <FontAwesomeIcon icon={faFileImport} />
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
            aria-label="Escolher a ROM manualmente"
            disabled={!!running}
            onClick={chooseRom}
          >
            <FontAwesomeIcon icon={faFolderOpen} />
          </button>
          <button
            type="button"
            className="recompIconBtn"
            title={`Abrir ${item.repo} no ${resolveGitPlatform({ url: item.repoUrl, host: item.host, hostName: item.hostName }).label}`}
            aria-label={`Abrir a página do projeto ${item.repo}`}
            onClick={() =>
              window.api.openExternalUrl(
                item.repoUrl || `https://github.com/${item.repo}`
              )
            }
          >
            <GitPlatformIcon
              url={item.repoUrl || `https://github.com/${item.repo}`}
              host={item.host}
              hostName={item.hostName}
              size={14}
            />
          </button>
          {notes &&
            (() => {
              const { has, alert } = recompCardNotes(item, state)
              if (!has) return null
              return (
                <button
                  type="button"
                  className={`recompIconBtn recompNotesBtn${notes.anchor ? ' open' : ''}${alert ? ' alert' : ''}`}
                  title={
                    notes.anchor
                      ? 'Fechar as mensagens'
                      : 'Ver as mensagens deste recomp'
                  }
                  aria-label="Mensagens"
                  aria-expanded={Boolean(notes.anchor)}
                  onClick={(event) =>
                    notes.setAnchor(notes.anchor ? null : event.currentTarget)
                  }
                >
                  <FontAwesomeIcon icon={faListUl} />
                </button>
              )
            })()}
          {installed && !running && (
            <button
              type="button"
              className="recompIconBtn"
              title={`Reinstalar ${item.name} (baixa de novo e troca os arquivos do jogo; os saves e a ROM ficam)`}
              aria-label={`Reinstalar ${item.name}`}
              disabled={busy}
              onClick={() => setConfirm('reinstall')}
            >
              <FontAwesomeIcon icon={faRedo} />
            </button>
          )}
          {installed && !running && (
            <button
              type="button"
              className="recompIconBtn danger"
              title={`Desinstalar ${item.name} (apaga a pasta do recomp; a ROM não é tocada)`}
              aria-label={`Desinstalar ${item.name}`}
              onClick={() => setConfirm('uninstall')}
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
  // Avisos longos ficam fechados; o botão de mensagens (lista) abre e fecha.
  const [notesAnchor, setNotesAnchor] = useState<HTMLElement | null>(null)
  const cardNotes = recompCardNotes(item, state)

  return (
    // O card todo abre os detalhes do jogo (fora dos botões, campos e da linha da ROM, que têm ação própria).
    <article
      className={`recompCard${installed ? ' installed' : ''}${!item.supported ? ' unsupported' : ''}${onOpen ? ' clickable' : ''}`}
      onClick={(event) => {
        if (!onOpen) return
        const target = event.target as HTMLElement
        if (
          target.closest(
            'button, a, input, select, label, [role="button"], .recompRom'
          )
        )
          return
        onOpen(item.id)
      }}
    >
      <div
        className="recompCover clickable"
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
        {/* Placa de aviso: o recomp pede uma ação sua; um clique abre a janela de mensagens. */}
        {cardNotes.alert && <WarningSign onOpen={setNotesAnchor} />}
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
        <h3 title={item.game || item.name} className="clickable">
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
        <RecompFlags item={item} />
        <RomLine
          item={item}
          onClear={() => onAction('clearRom', item.id)}
          hideHint
        />

        <RecompActions
          item={item}
          state={state}
          busy={busy}
          onAction={onAction}
          onInstall={onOpen ? () => onOpen(item.id) : undefined}
          notes={{
            anchor: notesAnchor,
            setAnchor: setNotesAnchor,
            extra: romLineHasHint(item),
            hint: romLineHasHint(item) ? romHintText(item) : undefined
          }}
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
  // Filtros extras; "Só instalados" e "Ocultar instalados" se excluem.
  const [hideInstalled, setHideInstalled] = useState(false)
  const [onlyUpdates, setOnlyUpdates] = useState(false)
  const [hideEnded, setHideEnded] = useState(false)
  const [onlyEasySetup, setOnlyEasySetup] = useState(false)
  const [hideUnsupported, setHideUnsupported] = useState(false)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  // Aviso passageiro (some sozinho): confirmações como "adicionado à fila manual".
  const [toast, setToast] = useState('')
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 6000)
    return () => clearTimeout(timer)
  }, [toast])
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
          hideInstalled,
          onlyUpdates,
          hideEnded,
          onlyEasySetup,
          hideUnsupported,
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
    [
      debounced,
      origin,
      onlyWithRom,
      onlyInstalled,
      hideInstalled,
      onlyUpdates,
      hideEnded,
      onlyEasySetup,
      hideUnsupported
    ]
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
          setToast(
            'Adicionado à fila manual em Downloads. Quando a ROM compatível estiver pronta, confirme lá para iniciar.'
          )
          return next
        }
        case 'removeManual':
          return window.api.recompRemoveManual(id)
        case 'reapply':
          return window.api.recompReapply(id)
        case 'reinstall':
          return window.api.recompReinstall(id)
        case 'uninstall': {
          const next = await window.api.recompUninstall(id, true)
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
        {/* Logo + nome da loja à direita, com o "Atualizar catálogo" ao lado (só existe na aba Recomp).
            A pasta de ROMs é vigiada sozinha; o "ler de novo" manual fica na tela de Pastas. */}
        <div className="recompToolbarActions">
          <span className="recompBrand">
            <RecompLogo size={22} /> Recomp
          </span>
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
          <option value="">Todas as plataformas</option>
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
            onChange={(event) => {
              setOnlyInstalled(event.target.checked)
              if (event.target.checked) setHideInstalled(false)
            }}
          />{' '}
          Só instalados
        </label>
        <label>
          <input
            type="checkbox"
            checked={hideInstalled}
            onChange={(event) => {
              setHideInstalled(event.target.checked)
              if (event.target.checked) {
                setOnlyInstalled(false)
                setOnlyUpdates(false)
              }
            }}
          />{' '}
          Ocultar instalados
        </label>
        <label title="Só os instalados que têm versão nova">
          <input
            type="checkbox"
            checked={onlyUpdates}
            onChange={(event) => {
              setOnlyUpdates(event.target.checked)
              if (event.target.checked) setHideInstalled(false)
            }}
          />{' '}
          Só com atualização
        </label>
        <label title="Esconde projetos arquivados ou que o desenvolvedor parou">
          <input
            type="checkbox"
            checked={hideEnded}
            onChange={(event) => setHideEnded(event.target.checked)}
          />{' '}
          Ocultar encerrados
        </label>
        <label title="Só os que o RecompLauncher marca como Configuração fácil">
          <input
            type="checkbox"
            checked={onlyEasySetup}
            onChange={(event) => setOnlyEasySetup(event.target.checked)}
          />{' '}
          Só configuração fácil
        </label>
        <label title="Esconde arquivo suspeito, ainda não lançado, só código-fonte e outros que não dá para instalar">
          <input
            type="checkbox"
            checked={hideUnsupported}
            onChange={(event) => setHideUnsupported(event.target.checked)}
          />{' '}
          Ocultar indisponíveis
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
      {toast && (
        <div className="recompToast" role="status" onClick={() => setToast('')}>
          {toast}
        </div>
      )}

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
