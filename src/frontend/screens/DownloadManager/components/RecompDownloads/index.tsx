import './index.css'
import { useEffect, useState } from 'react'
import type { RecompJob, RecompState } from 'common/types/recomp'
import RecompLogo from 'frontend/screens/ExternalGames/Recomp/RecompLogo'

const PHASES: Record<RecompJob['status'], string> = {
  queued: 'Na fila',
  downloading: 'Baixando',
  verifying: 'Conferindo',
  extracting: 'Instalando',
  preparing: 'Recompilando',
  done: 'Concluído',
  error: 'Falhou'
}

const KINDS: Record<NonNullable<RecompJob['kind']>, string> = {
  install: 'Instalação',
  update: 'Atualização',
  rom: 'Reconfiguração com a ROM'
}

const time = (value?: string) =>
  value ? new Date(value).toLocaleString('pt-BR') : ''

const bytes = (value: number) =>
  value >= 1024 ** 3
    ? `${(value / 1024 ** 3).toFixed(2)} GB`
    : `${Math.round(value / 1024 ** 2)} MB`

/**
 * Recomps na página Downloads: download, instalação e recompilação com %, e as falhas ficam aqui com o
 * código único, o log das etapas e a exportação do relatório até o usuário dispensar.
 */
export default function RecompDownloads() {
  const [state, setState] = useState<RecompState>()
  const [openLog, setOpenLog] = useState<string>()
  const [notice, setNotice] = useState<string>()

  useEffect(() => {
    let alive = true
    window.api
      .recompGetState()
      .then((next) => alive && setState(next))
      .catch(() => undefined)
    const stop = window.api.onRecompUpdated((_event, next) => setState(next))
    return () => {
      alive = false
      stop()
    }
  }, [])

  const jobs = Object.values(state?.jobs || {}).sort((a, b) => {
    const rank = (job: RecompJob) =>
      job.status === 'error' ? 0 : job.status === 'done' ? 2 : 1
    return (
      rank(a) - rank(b) ||
      (a.position ?? 99) - (b.position ?? 99) ||
      (b.startedAt || '').localeCompare(a.startedAt || '')
    )
  })
  if (!jobs.length) return null

  const exportReport = async (id: string) => {
    try {
      const path = await window.api.recompExportJobReport(id)
      if (path) setNotice(`Relatório salvo em ${path}`)
    } catch (error) {
      setNotice(String(error))
    }
  }
  const copyReport = async (id: string) => {
    try {
      await navigator.clipboard.writeText(await window.api.recompJobReport(id))
      setNotice('Relatório copiado.')
    } catch (error) {
      setNotice(String(error))
    }
  }

  return (
    <section className="recompDownloads">
      <div className="downloadManagerSectionHeader">
        <h5 className="downloadManagerSectionTitle">
          <RecompLogo size={16} /> RECOMPS ({jobs.length})
        </h5>
      </div>
      {notice && (
        <p className="recompDownloadsNotice" onClick={() => setNotice('')}>
          {notice}
        </p>
      )}
      <div className="recompDownloadsList">
        {jobs.map((job) => {
          const busy = !['done', 'error'].includes(job.status)
          const percent =
            job.total > 0
              ? Math.min(100, Math.round((job.bytes / job.total) * 100))
              : undefined
          return (
            <article
              key={job.id}
              className={`recompDownloadCard ${job.status}`}
            >
              <div className={`recompDownloadCover${busy ? ' busy' : ''}`}>
                {job.cover ? (
                  <img src={job.cover} alt="" />
                ) : (
                  <RecompLogo size={48} />
                )}
              </div>
              <div className="recompDownloadBody">
                <header>
                  <strong>{job.title}</strong>
                  <span className={`recompDownloadPhase ${job.status}`}>
                    {PHASES[job.status]}
                    {busy && percent !== undefined ? ` ${percent}%` : ''}
                  </span>
                </header>
                <p className="recompDownloadMeta">
                  {[
                    job.kind ? KINDS[job.kind] : job.update ? KINDS.update : '',
                    job.version ? `v${job.version.replace(/^v/i, '')}` : '',
                    job.position ? `#${job.position} na fila` : '',
                    job.status === 'downloading' && job.total > 0
                      ? `${bytes(job.bytes)} de ${bytes(job.total)}`
                      : '',
                    time(job.finishedAt || job.startedAt)
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {busy && (
                  <div className="recompDownloadBar">
                    <i
                      className={percent === undefined ? 'indeterminate' : ''}
                      style={
                        percent !== undefined
                          ? { width: `${percent}%` }
                          : undefined
                      }
                    />
                  </div>
                )}
                {job.status !== 'error' && job.message && (
                  <p className="recompDownloadMessage">{job.message}</p>
                )}
                {job.status === 'error' && (
                  <div className="recompDownloadError">
                    <p>{job.error}</p>
                    {job.errorCode && (
                      <code title="Cite este código ao pedir ajuda">
                        {job.errorCode}
                      </code>
                    )}
                  </div>
                )}
                <footer>
                  {(job.log?.length || 0) > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setOpenLog(openLog === job.id ? undefined : job.id)
                      }
                    >
                      {openLog === job.id ? 'Ocultar log' : 'Ver log'}
                    </button>
                  )}
                  {!busy && (
                    <>
                      <button
                        type="button"
                        onClick={() => void exportReport(job.id)}
                      >
                        Exportar relatório
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyReport(job.id)}
                      >
                        Copiar
                      </button>
                    </>
                  )}
                  {job.status === 'error' && (
                    <button
                      type="button"
                      onClick={() =>
                        (job.kind === 'rom'
                          ? window.api.recompReapply(job.id)
                          : window.api.recompInstall(job.id)
                        )
                          .then(setState)
                          .catch((error) => setNotice(String(error)))
                      }
                    >
                      Tentar de novo
                    </button>
                  )}
                  {busy ? (
                    <button
                      type="button"
                      className="danger"
                      onClick={() =>
                        window.api.recompCancel(job.id).then(setState)
                      }
                    >
                      Cancelar
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        window.api.recompDismissJob(job.id).then(setState)
                      }
                    >
                      Dispensar
                    </button>
                  )}
                </footer>
                {openLog === job.id && (
                  <ol className="recompDownloadLog">
                    {(job.log || []).map((item, index) => (
                      <li key={`${item.at}-${index}`}>
                        <time>
                          {new Date(item.at).toLocaleTimeString('pt-BR')}
                        </time>
                        <span className={item.status}>
                          {PHASES[item.status]}
                        </span>
                        <span>{item.message}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
