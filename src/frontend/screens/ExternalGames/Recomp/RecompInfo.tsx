import { useEffect, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader
} from 'frontend/components/UI/Dialog'
import i18next from 'i18next'
import type { RecompFeedback, RecompListItem } from 'common/types/recomp'
import { localizeRecompLabel } from 'common/recompLabel'

const number = (value?: number) =>
  value === undefined ? '' : new Intl.NumberFormat('pt-BR').format(value)

const date = (value?: string) => {
  if (!value) return ''
  const parsed = new Date(value.length === 10 ? `${value}T12:00:00` : value)
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleDateString('pt-BR')
}

/** "há 3 horas", "há 2 dias"… como no RecompLauncher. */
const ago = (value: string) => {
  const time = new Date(value).getTime()
  if (Number.isNaN(time)) return value
  const minutes = Math.max(1, Math.round((Date.now() - time) / 60000))
  const format = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' })
  if (minutes < 60) return format.format(-minutes, 'minute')
  if (minutes < 60 * 24) return format.format(-Math.round(minutes / 60), 'hour')
  if (minutes < 60 * 24 * 30)
    return format.format(-Math.round(minutes / 1440), 'day')
  if (minutes < 60 * 24 * 365)
    return format.format(-Math.round(minutes / 43200), 'month')
  return format.format(-Math.round(minutes / 525600), 'year')
}

const SYSTEMS: Record<string, string> = {
  windows: 'Windows',
  linux: 'Linux',
  deck: 'Steam Deck',
  macos: 'Mac',
  mac: 'Mac',
  android: 'Android'
}
const systemName = (id: string) => SYSTEMS[id.toLowerCase()] || id

const VERDICTS = {
  runs: 'Funciona',
  issues: 'Com problemas',
  broken: 'Não funciona'
} as const

const scoreClass = (score: number) =>
  score >= 80 ? 'good' : score >= 50 ? 'mixed' : 'bad'

/**
 * Avaliações dos jogadores e ficha do recomp, no mesmo padrão do RecompLauncher: nota da versão atual e de
 * todas, por sistema, relatos recentes e os números do projeto (versões, tamanho, downloads, estrelas…).
 */
/** Avaliações do recomp direto da API do RecompLauncher (undefined = carregando, null = sem avaliações). */
export function useRecompFeedback(id: string) {
  const [feedback, setFeedback] = useState<RecompFeedback | null>()
  useEffect(() => {
    let alive = true
    setFeedback(undefined)
    window.api
      .recompFeedback(id)
      .then((data) => alive && setFeedback(data))
      .catch(() => alive && setFeedback(null))
    return () => {
      alive = false
    }
  }, [id])
  return feedback
}

type VerdictFilter = 'all' | 'runs' | 'issues' | 'broken'

export default function RecompInfo({
  item,
  feedback,
  reviewsOpen,
  onCloseReviews
}: {
  item: RecompListItem
  feedback: RecompFeedback | null | undefined
  /** Avaliações abertas pelo botão "Ler avaliações" da janela de detalhes. */
  reviewsOpen: boolean
  onCloseReviews: () => void
}) {
  // Filtros dos relatos: veredito, sistema e versão.
  const [verdict, setVerdict] = useState<VerdictFilter>('all')
  const [system, setSystem] = useState('all')
  const [onlyCurrent, setOnlyCurrent] = useState(false)
  useEffect(() => {
    setVerdict('all')
    setSystem('all')
    setOnlyCurrent(false)
  }, [item.id])
  const currentVersion = (feedback?.current?.version || '').replace(/^v/i, '')
  const reports = (feedback?.reports || []).filter(
    (report) =>
      (verdict === 'all' || report.verdict === verdict) &&
      (system === 'all' || report.system.toLowerCase() === system) &&
      (!onlyCurrent || report.version.replace(/^v/i, '') === currentVersion)
  )
  const reportSystems = [
    ...new Set(
      (feedback?.reports || []).map((report) => report.system.toLowerCase())
    )
  ].filter(Boolean)

  const facts: Array<[string, string]> = [
    ['Última versão', date(item.releasedAt)],
    ['Tamanho', item.size || ''],
    [
      'Versão mais recente',
      item.version ? `v${item.version.replace(/^v/i, '')}` : ''
    ],
    ['Primeira versão', date(item.firstReleasedAt)],
    ['Lançamentos', number(item.releaseCount)],
    ['Downloads', number(item.downloads)],
    [
      'Jogado no RecompLauncher',
      item.players !== undefined ? `${number(item.players)} PCs` : ''
    ],
    [
      'Na biblioteca de',
      feedback?.interest !== undefined
        ? `${number(feedback.interest)} pessoas`
        : ''
    ],
    [`Estrelas no ${item.hostName || 'GitHub'}`, number(item.stars)],
    ['Licença', item.license || ''],
    ['Funciona em', (item.systems || []).map(systemName).join(', ')],
    ['Console original', item.originName || ''],
    ['Desenvolvedor', item.author || item.repo.split('/')[0]],
    [`Issues abertas no ${item.hostName || 'GitHub'}`, number(item.issues)],
    [
      'Portáteis',
      item.handheld
        ? `${item.handheld.ok ? 'Ótimo' : 'Sem confirmação'}${item.handheld.devices.length ? ` (${item.handheld.devices.join(', ')})` : ''}`
        : ''
    ],
    [
      'Precisa de',
      localizeRecompLabel(item.needs, i18next.language || 'en', item.game) || ''
    ]
  ]
  const shown = facts.filter(([, value]) => value)
  const current = feedback?.current

  return (
    <div className="recompInfo">
      {reviewsOpen && (
        <Dialog
          showCloseButton
          onClose={onCloseReviews}
          className="recompReviewsDialog"
        >
          <DialogHeader>
            Avaliações · {item.game || item.name} - {item.name}
          </DialogHeader>
          <DialogContent>
            <section className="recompReviews">
              {feedback === undefined && (
                <p className="recompInfoMuted">Carregando avaliações…</p>
              )}
              {feedback === null && (
                <p className="recompInfoMuted">
                  Ainda não há avaliações deste recomp no RecompLauncher.
                </p>
              )}
              {feedback && (
                <>
                  <div className="recompScoreRow">
                    {feedback.score !== undefined && (
                      <div
                        className={`recompScore ${scoreClass(feedback.score)}`}
                      >
                        <strong>{feedback.score}%</strong>
                        <span>
                          {current
                            ? `nesta versão (v${current.version.replace(/^v/i, '')})`
                            : 'aprovação'}
                          {current
                            ? ` · ${number(current.total)} avaliações`
                            : ''}
                        </span>
                      </div>
                    )}
                    <div className="recompScoreAll">
                      {feedback.allScore !== undefined && (
                        <span>
                          Todas as versões:{' '}
                          <strong>{feedback.allScore}%</strong>
                        </span>
                      )}
                      <span>{number(feedback.total)} avaliações</span>
                      <span className="recompVerdicts">
                        <em className="good">
                          {number(feedback.verdicts.runs)} funcionam
                        </em>
                        <em className="mixed">
                          {number(feedback.verdicts.issues)} com problemas
                        </em>
                        <em className="bad">
                          {number(feedback.verdicts.broken)} não funcionam
                        </em>
                      </span>
                    </div>
                  </div>

                  {feedback.systems.length > 0 && (
                    <div className="recompSystems">
                      {feedback.systems.map((system) => (
                        <span
                          key={system.id}
                          className={`recompSystem ${scoreClass(system.score)}`}
                        >
                          {systemName(system.id)}{' '}
                          <strong>{system.score}%</strong>
                          <small>({number(system.total)})</small>
                        </span>
                      ))}
                    </div>
                  )}

                  {feedback.reports.length > 0 && (
                    <div className="recompReportFilters">
                      {(
                        [
                          ['all', 'Todos'],
                          ['runs', 'Funciona'],
                          ['issues', 'Com problemas'],
                          ['broken', 'Não funciona']
                        ] as Array<[VerdictFilter, string]>
                      ).map(([value, label]) => (
                        <button
                          type="button"
                          key={value}
                          className={`recompFilterChip ${value !== 'all' ? (value === 'runs' ? 'good' : value === 'issues' ? 'mixed' : 'bad') : ''}${verdict === value ? ' active' : ''}`}
                          onClick={() => setVerdict(value)}
                        >
                          {label}
                        </button>
                      ))}
                      <span className="recompFilterDivider" />
                      <button
                        type="button"
                        className={`recompFilterChip${system === 'all' ? ' active' : ''}`}
                        onClick={() => setSystem('all')}
                      >
                        Todos os sistemas
                      </button>
                      {reportSystems.map((id) => (
                        <button
                          type="button"
                          key={id}
                          className={`recompFilterChip${system === id ? ' active' : ''}`}
                          onClick={() => setSystem(id)}
                        >
                          {systemName(id)}
                        </button>
                      ))}
                      {currentVersion && (
                        <>
                          <span className="recompFilterDivider" />
                          <button
                            type="button"
                            className={`recompFilterChip${onlyCurrent ? ' active' : ''}`}
                            onClick={() => setOnlyCurrent(!onlyCurrent)}
                          >
                            Só a v{currentVersion}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {feedback.reports.length > 0 && (
                    <p className="recompInfoMuted recompReportsCount">
                      {reports.length} de {feedback.reports.length} relatos mais
                      recentes (o RecompLauncher mostra os{' '}
                      {feedback.reports.length} últimos de{' '}
                      {number(feedback.total)})
                    </p>
                  )}
                  {feedback.reports.length > 0 && reports.length === 0 && (
                    <p className="recompInfoMuted">
                      Nenhum relato com esses filtros entre os mais recentes.
                    </p>
                  )}
                  {reports.length > 0 && (
                    <ul className="recompReports">
                      {reports.map((report, index) => (
                        <li key={`${report.when}-${index}`}>
                          <span
                            className={`recompVerdict ${report.verdict === 'runs' ? 'good' : report.verdict === 'issues' ? 'mixed' : 'bad'}`}
                          >
                            {VERDICTS[report.verdict]}
                          </span>
                          <span className="recompReportMeta">
                            {[
                              systemName(report.system),
                              report.version,
                              ago(report.when)
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          {report.specs && (
                            <span className="recompReportSpecs">
                              {report.specs}
                            </span>
                          )}
                          {report.note && (
                            <span className="recompReportNote">
                              “{report.note}”
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </section>
          </DialogContent>
        </Dialog>
      )}

      <section className="recompFacts">
        <h4>Sobre este recomp</h4>
        <dl>
          {shown.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {item.links && item.links.length > 0 && (
          <div className="recompLinks">
            {item.links.map((link) => (
              <a
                key={link.url}
                href={link.url}
                target="_blank"
                rel="noreferrer"
              >
                {link.host.replace(/^www\./, '')}
              </a>
            ))}
          </div>
        )}
      </section>

      {(item.description ||
        item.adds ||
        item.credits ||
        item.setupSteps?.length) && (
        <section className="recompProject">
          {item.description && item.description !== item.blurb && (
            <>
              <h4>Descrição do projeto (do desenvolvedor, em inglês)</h4>
              <p>{item.description}</p>
            </>
          )}
          {item.adds && (
            <>
              <h4>O que acrescenta ao jogo</h4>
              <p>{item.adds}</p>
            </>
          )}
          {item.setupSteps && item.setupSteps.length > 0 && (
            <>
              <h4>Passos depois de instalar</h4>
              <ol>
                {item.setupSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </>
          )}
          {item.credits && (
            <>
              <h4>Créditos</h4>
              <p className="recompCredits">{item.credits}</p>
            </>
          )}
        </section>
      )}
    </div>
  )
}
