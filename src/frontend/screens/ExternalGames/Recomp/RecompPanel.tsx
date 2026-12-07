import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faCheckCircle,
  faCog,
  faDownload,
  faExclamationTriangle,
  faFolderOpen,
  faGamepad,
  faSearch,
  faSpinner,
  faSyncAlt,
  faTimes,
  faTrashAlt,
  faWrench
} from '@fortawesome/free-solid-svg-icons'
import { faGithub } from '@fortawesome/free-brands-svg-icons'
import type { RecompListItem, RecompState } from 'common/types/recomp'
import fallbackImage from 'frontend/assets/heroic_card.jpg'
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
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}

function errorText(error: unknown) {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

function SetupView({ state, onDone, onCancel }: { state: RecompState; onDone: (next: RecompState) => void; onCancel?: () => void }) {
  const [installDirectory, setInstallDirectory] = useState(state.settings.installDirectory)
  const [romsDirectory, setRomsDirectory] = useState(state.settings.romsDirectory)
  const [autoUpdate, setAutoUpdate] = useState(state.settings.autoUpdate)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const pick = async (kind: 'install' | 'roms') => {
    const folder = await window.api.recompPickFolder(kind)
    if (!folder) return
    if (kind === 'install') setInstallDirectory(folder)
    else setRomsDirectory(folder)
  }

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      onDone(await window.api.recompSaveSettings({ installDirectory, romsDirectory, autoUpdate }))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="recompSetup">
      <div className="recompSetupHeader">
        <FontAwesomeIcon icon={faGamepad} />
        <div>
          <h2>{state.configured ? 'Pastas do Recomp' : 'Configurar o Recomp'}</h2>
          <p>
            Recomps são versões nativas para PC de jogos de console. Você usa a sua própria ROM ou imagem de disco e o Ghost
            baixa, instala e mantém o recomp atualizado.
          </p>
        </div>
      </div>

      <div className="recompSetupField">
        <span className="recompSetupLabel">1. Pasta de instalação dos recomps</span>
        <div className="recompSetupRow">
          <input readOnly value={installDirectory} placeholder="Ex.: D:\Jogos\Recomps" />
          <button type="button" onClick={() => void pick('install')}>
            <FontAwesomeIcon icon={faFolderOpen} /> Escolher
          </button>
        </div>
        <small>Cada recomp ganha uma pasta própria aqui dentro.</small>
      </div>

      <div className="recompSetupField">
        <span className="recompSetupLabel">2. Pasta das suas ROMs e imagens de disco</span>
        <div className="recompSetupRow">
          <input readOnly value={romsDirectory} placeholder="Ex.: D:\ROMs" />
          <button type="button" onClick={() => void pick('roms')}>
            <FontAwesomeIcon icon={faFolderOpen} /> Escolher
          </button>
        </div>
        <small>As subpastas também são lidas. O Ghost associa cada ROM ao recomp certo pelo dump, pelo cabeçalho ou pelo nome.</small>
      </div>

      <label className="recompSetupCheck">
        <input type="checkbox" checked={autoUpdate} onChange={(event) => setAutoUpdate(event.target.checked)} />
        Atualizar os recomps instalados automaticamente quando sair versão nova
      </label>

      {error && <div className="recompError">{error}</div>}

      <div className="recompSetupActions">
        {onCancel && (
          <button type="button" className="recompGhostBtn" onClick={onCancel}>
            Cancelar
          </button>
        )}
        <button type="button" className="recompPrimaryBtn" disabled={!installDirectory || !romsDirectory || saving} onClick={() => void save()}>
          {saving ? <FontAwesomeIcon icon={faSpinner} spin /> : <FontAwesomeIcon icon={faCheckCircle} />}
          {state.configured ? 'Salvar' : 'Salvar e ver os recomps'}
        </button>
      </div>
      <p className="recompCredit">
        Catálogo:{' '}
        <a href="#" onClick={(event) => { event.preventDefault(); window.api.openExternalUrl('https://github.com/elripalda/RecompLauncher') }}>
          RecompLauncher
        </a>{' '}
        (GPL-3.0). Cada recomp pertence ao seu desenvolvedor.
      </p>
    </section>
  )
}

function RomLine({ item }: { item: RecompListItem }) {
  if (item.rom)
    return (
      <div className="recompRom ok" title={item.rom.path}>
        <FontAwesomeIcon icon={faCheckCircle} /> {fileName(item.rom.path)} <em>({ROM_METHOD[item.rom.method]})</em>
      </div>
    )
  if (item.romHow === 'none') return <div className="recompRom muted">Não precisa de ROM</div>
  return (
    <div className="recompRom missing" title={item.romLabel || item.needs}>
      <FontAwesomeIcon icon={faExclamationTriangle} /> ROM não encontrada
      {item.romExtensions.length > 0 && <em> ({item.romExtensions.map((ext) => `.${ext}`).join(', ')})</em>}
    </div>
  )
}

function RecompCard({ item, state, busy, onAction }: {
  item: RecompListItem
  state: RecompState
  busy: boolean
  onAction: (action: 'install' | 'reapply' | 'uninstall' | 'rom' | 'cancel' | 'dismiss', id: string) => void
}) {
  const job = state.jobs[item.id]
  const running = job && !['done', 'error'].includes(job.status)
  const installed = state.installed[item.id] || item.installed
  const updateAvailable = Boolean(installed && item.tag && installed.tag !== item.tag)
  const percent = job && job.total ? Math.min(100, Math.round((job.bytes / job.total) * 100)) : undefined
  const needsPrepare = installed && item.prepare && installed.prepared === false

  return (
    <article className={`recompCard${installed ? ' installed' : ''}${!item.supported ? ' unsupported' : ''}`}>
      <div className="recompCover">
        <img
          src={item.cover || item.hero || fallbackImage}
          alt={item.name}
          loading="lazy"
          onError={(event) => {
            event.currentTarget.src = fallbackImage
          }}
        />
        <span className="recompOrigin">{item.originName}</span>
        {installed && <span className="recompInstalledBadge">{updateAvailable ? 'Atualização' : 'Instalado'}</span>}
      </div>
      <div className="recompBody">
        <h3 title={item.name}>{item.name}</h3>
        <div className="recompGame" title={item.game}>{item.game}</div>
        <div className="recompMeta">
          <span>v{item.version}</span>
          {item.size && <span>{item.size}</span>}
          {installed && installed.tag !== item.tag && <span className="warn">instalado {installed.tag}</span>}
        </div>
        <RomLine item={item} />

        {running && (
          <div className="recompProgress">
            <div className="recompProgressBar">
              <div style={{ width: `${percent ?? 8}%` }} className={percent === undefined ? 'indeterminate' : ''} />
            </div>
            <span>
              {job.message || job.status}
              {job.status === 'downloading' && job.total > 0 && ` · ${formatBytes(job.bytes)} de ${formatBytes(job.total)}`}
            </span>
          </div>
        )}
        {job?.status === 'error' && (
          <div className="recompError small" onClick={() => onAction('dismiss', item.id)} title="Clique para fechar">
            {job.error}
          </div>
        )}
        {job?.status === 'done' && job.message && (
          <div className="recompDone" onClick={() => onAction('dismiss', item.id)} title="Clique para fechar">
            {job.message}
          </div>
        )}
        {!item.supported && <div className="recompUnsupported">{item.unsupportedReason}</div>}

        <div className="recompActions">
          {running ? (
            <button type="button" className="recompGhostBtn" onClick={() => onAction('cancel', item.id)}>
              <FontAwesomeIcon icon={faTimes} /> Cancelar
            </button>
          ) : !installed ? (
            <button type="button" className="recompPrimaryBtn" disabled={!item.supported || busy} onClick={() => onAction('install', item.id)}>
              <FontAwesomeIcon icon={faDownload} /> Instalar
            </button>
          ) : updateAvailable ? (
            <button type="button" className="recompPrimaryBtn" disabled={busy} onClick={() => onAction('install', item.id)}>
              <FontAwesomeIcon icon={faSyncAlt} /> Atualizar
            </button>
          ) : needsPrepare ? (
            <button type="button" className="recompPrimaryBtn" disabled={busy || !item.rom} onClick={() => onAction('reapply', item.id)}>
              <FontAwesomeIcon icon={faWrench} /> Preparar
            </button>
          ) : (
            <span className="recompReady">
              <FontAwesomeIcon icon={faCheckCircle} /> Na Biblioteca
            </span>
          )}
          <button type="button" className="recompIconBtn" title="Escolher a ROM manualmente" disabled={!!running} onClick={() => onAction('rom', item.id)}>
            <FontAwesomeIcon icon={faFolderOpen} />
          </button>
          <button type="button" className="recompIconBtn" title={`Abrir ${item.repo} no GitHub`} onClick={() => window.api.openExternalUrl(`https://github.com/${item.repo}`)}>
            <FontAwesomeIcon icon={faGithub} />
          </button>
          {installed && !running && (
            <button type="button" className="recompIconBtn danger" title="Desinstalar" onClick={() => onAction('uninstall', item.id)}>
              <FontAwesomeIcon icon={faTrashAlt} />
            </button>
          )}
        </div>
      </div>
    </article>
  )
}

export default function RecompPanel({ query }: { query: string }) {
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

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), 300)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    void window.api.recompGetState().then(setState)
    return window.api.onRecompUpdated((_event, next) => setState(next))
  }, [])

  const hasState = Boolean(state)
  const load = useCallback(async (nextPage: number, append: boolean) => {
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
      setItems((previous) => (append ? [...previous, ...result.items] : result.items))
      setTotal(result.total)
      setPage(nextPage)
      setNotice('')
    } catch (err) {
      if (id === request.current) setNotice(errorText(err))
    } finally {
      if (id === request.current) setLoading(false)
    }
  }, [debounced, origin, onlyWithRom, onlyInstalled])

  useEffect(() => {
    if (hasState) void load(1, false)
  }, [hasState, load])

  // Recarrega a lista quando uma instalação termina (ROM, versão e botões mudam).
  useEffect(() => {
    if (!state) return
    const key = Object.values(state.jobs).filter((job) => job.status === 'done' || job.status === 'error').map((job) => `${job.id}:${job.status}`).sort().join('|') +
      `#${Object.keys(state.installed).length}#${state.catalogCheckedAt || ''}`
    if (finishedJobs.current && finishedJobs.current !== key) void load(1, false)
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

  const onAction = (action: 'install' | 'reapply' | 'uninstall' | 'rom' | 'cancel' | 'dismiss', id: string) => {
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
        case 'cancel':
          return window.api.recompCancel(id)
        case 'dismiss':
          return window.api.recompDismissJob(id)
      }
    })
  }

  const activeJobs = useMemo(() => Object.values(state?.jobs || {}).filter((job) => !['done', 'error'].includes(job.status)), [state])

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
            {state.catalogCheckedAt && ` · catálogo de ${formatDate(state.catalogCheckedAt)}`}
            {installedCount > 0 && ` · ${installedCount} instalado(s)`}
            {state.settings.autoUpdate ? ' · atualização automática ligada' : ' · atualização automática desligada'}
          </span>
        </div>
        <div className="recompToolbarActions">
          <button type="button" className="recompGhostBtn" disabled={busy} onClick={() => void run(async () => {
            const next = await window.api.recompRescanRoms()
            await load(1, false)
            return next
          })} title="Ler a pasta de ROMs de novo">
            <FontAwesomeIcon icon={faSearch} /> Procurar ROMs
          </button>
          <button type="button" className="recompGhostBtn" disabled={busy} onClick={() => void run(async () => {
            const next = await window.api.recompCheckUpdates()
            await load(1, false)
            return next
          })} title="Baixar o catálogo de novo e atualizar os recomps instalados">
            <FontAwesomeIcon icon={faSyncAlt} spin={busy} /> Atualizar catálogo
          </button>
          <button type="button" className={state.configured ? 'recompGhostBtn' : 'recompPrimaryBtn'} onClick={() => setEditingSettings(true)} title="Pastas e atualização automática">
            <FontAwesomeIcon icon={faCog} /> {state.configured ? 'Pastas' : 'Configurar pastas'}
          </button>
        </div>
      </div>

      <div className="recompFilters">
        <select value={origin} onChange={(event) => setOrigin(event.target.value)}>
          <option value="">Todos os consoles</option>
          {state.origins.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} ({item.count})
            </option>
          ))}
        </select>
        <label>
          <input type="checkbox" checked={onlyWithRom} onChange={(event) => setOnlyWithRom(event.target.checked)} /> Só com ROM encontrada
        </label>
        <label>
          <input type="checkbox" checked={onlyInstalled} onChange={(event) => setOnlyInstalled(event.target.checked)} /> Só instalados
        </label>
        {activeJobs.length > 0 && (
          <span className="recompJobsBadge">
            <FontAwesomeIcon icon={faSpinner} spin /> {activeJobs.length} em andamento
          </span>
        )}
      </div>

      {state.catalogError && <div className="recompError">Não foi possível atualizar o catálogo: {state.catalogError}</div>}
      {notice && <div className="recompError">{notice}</div>}

      {loading && !items.length ? (
        <div className="recompLoading">
          <FontAwesomeIcon icon={faSpinner} spin /> Lendo o catálogo e a sua pasta de ROMs…
        </div>
      ) : !items.length ? (
        <div className="recompEmpty">Nenhum recomp encontrado com esses filtros.</div>
      ) : (
        <div className="recompGrid">
          {items.map((item) => (
            <RecompCard key={item.id} item={item} state={state} busy={busy} onAction={onAction} />
          ))}
        </div>
      )}

      {items.length < total && (
        <div className="recompMore">
          <button type="button" className="recompGhostBtn" disabled={loading} onClick={() => void load(page + 1, true)}>
            {loading ? <FontAwesomeIcon icon={faSpinner} spin /> : null} Carregar mais ({total - items.length})
          </button>
        </div>
      )}

      <p className="recompCredit">
        Catálogo:{' '}
        <a href="#" onClick={(event) => { event.preventDefault(); window.api.openExternalUrl('https://github.com/elripalda/RecompLauncher') }}>
          RecompLauncher
        </a>{' '}
        (GPL-3.0). Cada recomp é baixado do GitHub do seu desenvolvedor.
      </p>
    </section>
  )
}
