import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faLayerGroup } from '@fortawesome/free-solid-svg-icons'
import type { GhostSearchResult } from 'common/types/plugins'
import type { RecompListItem, RecompState } from 'common/types/recomp'
import fallbackImage from 'frontend/assets/heroic_card.jpg'
import GameDetailsPanel from '../GameDetailsPanel'
import {
  QueueBadge,
  RecompActions,
  RomFolderTip,
  RomLine,
  ScanBadge,
  type RecompAction
} from './RecompPanel'
import { useState, type ReactNode } from 'react'
import AutoScroll from './AutoScroll'
import RecompInfo, { useRecompFeedback } from './RecompInfo'
import RecompExtrasPanel from './RecompExtrasPanel'
import { compatibilityTags, contentStatus, needText } from './contentStatus'
import './recomp.css'
import { recompProjectFlag } from './projectStatus'

const compact = (value?: number) =>
  value === undefined
    ? ''
    : new Intl.NumberFormat('pt-BR', {
        notation: 'compact',
        maximumFractionDigits: 1
      }).format(value)

const HIGHLIGHTS: Record<string, string> = {
  'easy setup': 'Configuração fácil',
  'settings in the launcher': 'Ajustes no launcher',
  'most downloaded': 'Mais baixado'
}
const highlight = (text: string) => HIGHLIGHTS[text.toLowerCase()] || text

const shortDate = (value?: string) => {
  if (!value) return ''
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('pt-BR')
}

/** Normaliza o jogo original para juntar as versões (recomps diferentes do mesmo jogo). */
export const recompGameKey = (item: RecompListItem) =>
  (item.game || item.name)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/** Recomp no formato de resultado de loja, para o painel "Detalhes do jogo". */
export function recompAsSearchResult(item: RecompListItem): GhostSearchResult {
  const about = item.about
  return {
    id: `recomp:${item.id}`,
    title: item.game || item.name,
    coverUrl: item.cover || item.hero,
    providerId: 'recomp',
    providerName: 'RecompLauncher',
    size: item.size,
    version: item.version ? `v${item.version.replace(/^v/i, '')}` : undefined,
    releaseDate: about?.released,
    sourceDate: item.releasedAt,
    publicationDate: item.firstReleasedAt,
    uploader: item.author,
    cracker: item.author,
    developer: about?.developer,
    publisher: about?.publisher,
    genre: about?.genres?.join(', '),
    mode: about?.modes?.join(', '),
    // "Ler avaliações" leva à nota do jogo (IGDB); sem ela, ao GitHub do projeto.
    pageUrl: about?.url || item.repoUrl || `https://github.com/${item.repo}`,
    rating:
      about?.rating !== undefined ? (about.rating / 20).toFixed(1) : undefined,
    recommendPercent:
      item.playersApproval !== undefined
        ? `${item.playersApproval}% dos jogadores`
        : undefined,
    deckCompatibility: item.handheld
      ? item.handheld.ok
        ? 'Verified'
        : 'Unknown'
      : undefined,
    platform: 'windows',
    recompOrigin: item.origin,
    recompOriginName: item.originName,
    providerIcon: item.icon,
    sourceBadge: item.recommended ? 'Recomendada' : undefined,
    scanStatus: item.scan,
    projectFlag: recompProjectFlag(item),
    // Todas as informações do RecompLauncher sobre esta versão, na faixa de informações do jogo.
    detailHighlights: [
      item.scan === 'green'
        ? '🛡 Seguro (checagem antivírus do RecompLauncher)'
        : '',
      item.scan === 'yellow'
        ? '⚠ Atenção: a checagem antivírus teve alertas'
        : '',
      item.recommended ? '★ Recomendada pelo RecompLauncher' : '',
      item.packageName
        ? `📦 Faz parte de ${item.packageName}${item.packageGameCount ? ` (${item.packageGameCount} jogos)` : ''}`
        : '',
      ((flag) =>
        flag
          ? `${flag.tone === 'danger' ? '⛔' : flag.tone === 'warn' ? '⏸' : '✔'} ${flag.text}${flag.state === 'complete' ? '' : flag.state === 'ended' ? ' (sem novas versões)' : ' (sem previsão de novas versões)'}`
          : '')(recompProjectFlag(item)),
      item.easySetup ? '✔ Configuração fácil' : '',
      item.setupRequired ? '⚙ Configuração necessária' : '',
      item.developerVerified ? '✔ Desenvolvedor verificado' : '',
      item.playersApproval !== undefined
        ? `👍 ${item.playersApproval}% dos jogadores aprovam`
        : '',
      ...(item.highlights || []).map(highlight),
      // Atualização, DLCs e addons que o recomp aceita: o usuário sabe antes de baixar.
      ...compatibilityTags(item),
      // Etiquetas do projeto no RecompLauncher (Save States, Mods, Widescreen…).
      ...(item.tags || []).map((tag) => `🏷 ${tag}`),
      item.downloads !== undefined
        ? `⬇ ${compact(item.downloads)} downloads`
        : '',
      item.players !== undefined ? `👥 ${compact(item.players)} jogadores` : '',
      item.stars !== undefined
        ? `★ ${compact(item.stars)} estrelas no ${item.hostName || 'GitHub'}`
        : '',
      about?.rating !== undefined
        ? `Nota do jogo (crítica e jogadores): ${Math.round(about.rating)}/100`
        : '',
      item.handheld
        ? `🎮 ${item.handheld.ok ? 'Ótimo no Deck' : 'Deck sem confirmação'}${item.handheld.reports ? ` (${item.handheld.reports} relatos)` : ''}`
        : '',
      item.releaseCount !== undefined
        ? `${item.releaseCount} releases${item.firstReleasedAt ? ` desde ${shortDate(item.firstReleasedAt)}` : ''}`
        : '',
      [item.originName, item.license ? `Licença ${item.license}` : '']
        .filter(Boolean)
        .join(' · ')
    ].filter(Boolean)
  }
}

/** Card de fonte "Recomp · nome", no mesmo padrão das lojas em "Fontes disponíveis para download". */
export const recompSourceCard = (item: RecompListItem): GhostSearchResult => ({
  ...recompAsSearchResult(item),
  providerName: `Recomp · ${item.name}`,
  // No card de fonte o autor vai como "Por <autor>", igual às lojas.
  cracker: undefined
})

const titleWords = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)

/** O recomp é do mesmo jogo que este título de loja? */
export function recompMatchesTitle(item: RecompListItem, title: string) {
  const game = recompGameKey(item).split(' ').filter(Boolean)
  const words = titleWords(title)
  return (
    game.length > 0 &&
    words.length > 0 &&
    (game.every((word) => words.includes(word)) ||
      words.every((word) => game.includes(word)))
  )
}

type Props = {
  item: RecompListItem
  versions: RecompListItem[]
  state: RecompState
  busy: boolean
  onSelectVersion: (id: string) => void
  onAction: (action: RecompAction, id: string) => void
  onGameplay: () => void
  /** Fontes das lojas para o mesmo jogo: ficam lado a lado com as versões do recomp. */
  storeSources?: GhostSearchResult[]
  onSelectStoreSource?: (source: GhostSearchResult) => void
  /** Seletor "Instalar em" (HD/pasta) para a primeira instalação; recebe se há outro projeto do mesmo console instalado. */ installDestination?: (
    sameConsoleInstalled: boolean
  ) => ReactNode
  /** Botões de pastas (Gerenciar/Adicionar) no topo do card "Versão selecionada", do lado direito. */
  folderActions?: ReactNode
}

/**
 * Jogo base, atualização, DLCs, chaves e outras entradas que o recomp aceita: o que o Ghost usou, o que falta (com
 * nome, ID do título, versão e formato do arquivo) e o que está na pasta de ROMs sem ter sido aplicado. Sem rolagem.
 */
const STATE_MARK: Record<string, string> = {
  found: '✓',
  missing: '✕',
  unused: '+',
  undeclared: '!',
  unchecked: '?',
  info: '•'
}
const STATE_TEXT: Record<string, string> = {
  found: '',
  missing: ' · falta',
  unused: ' · na pasta de ROMs, ainda não aplicada',
  undeclared: ' · encontrada, mas o recomp não declara suporte',
  unchecked: ' · não conferido pelo Ghost',
  info: ''
}

function RecompContentNotice({
  item,
  busy,
  onReprepare
}: {
  item: RecompListItem
  busy: boolean
  onReprepare: () => void
}) {
  const status = contentStatus(item)
  if (!status) return null
  const tone = status.incomplete
    ? ' incomplete'
    : status.unchecked
      ? ' unchecked'
      : ' complete'
  const title = status.autoPreparing
    ? 'Ghost encontrou conteúdo não aplicado: preparando de novo'
    : status.actionable
      ? 'Instalação incompleta: há DLC na pasta de ROMs ainda não aplicada'
      : status.incomplete
        ? 'Instalação incompleta: faltam arquivos que este recomp aceita'
        : status.unchecked
          ? 'Atualização e DLCs ainda não conferidas nesta instalação'
          : 'Instalação completa: atualização e DLCs aplicadas'
  return (
    <div className={`recompContentNotice${tone}`} role="status">
      <strong>{title}</strong>
      <ul>
        {status.lines.map((line, index) => (
          <li
            key={`${line.need.kind}-${line.need.id || ''}-${index}`}
            className={line.state}
            title={line.need.label}
          >
            <span className="recompContentMark">{STATE_MARK[line.state]}</span>
            <span className="recompContentText">
              {needText(line.need)}
              <em>
                {line.need.kind === 'game' || line.need.kind === 'keys'
                  ? ''
                  : line.need.optional
                    ? ' · opcional'
                    : ' · obrigatória'}
                {STATE_TEXT[line.state]}
              </em>
              {line.file ? ` · ${line.file}` : ''}
            </span>
          </li>
        ))}
      </ul>
      {status.autoFailed && (
        <span className="recompContentHint">
          A preparação automática com essa DLC falhou; o Ghost não tenta de novo
          sozinho. Veja o log em Downloads.
        </span>
      )}
      {(status.incomplete || status.unchecked) && !status.autoPreparing && (
        <div className="recompContentFooter">
          <span className="recompContentHint">
            {status.actionable || status.unchecked
              ? 'Prepare de novo para o Ghost aplicar o que está na pasta de ROMs (os saves são copiados antes).'
              : `Coloque o arquivo que falta em qualquer lugar dentro da pasta de ROMs${status.romsDirectory ? ` (${status.romsDirectory})` : ''}, até numa subpasta (ex.: "switch updates e dlcs"): o Ghost acha sozinho pelo ID do título (ex.: [${item.contentNeeds?.find((need) => need.titleId)?.titleId || '0100…'}]) e prepara de novo.`}
          </span>
          <button
            type="button"
            className="recompContentBtn"
            disabled={busy || !item.installed?.rom}
            onClick={onReprepare}
          >
            Preparar de novo
          </button>
        </div>
      )}
    </div>
  )
}

/** Detalhes de um recomp no mesmo padrão das lojas, com todas as versões do jogo. */
export default function RecompDetails({
  item,
  versions,
  state,
  busy,
  onSelectVersion,
  onAction,
  onGameplay,
  storeSources,
  onSelectStoreSource,
  installDestination,
  folderActions
}: Props) {
  // Número na fila de instalação no canto de cada card de versão.
  const withQueue = (version: RecompListItem): GhostSearchResult => ({
    ...recompSourceCard(version),
    queuePosition: state.jobs[version.id]?.position
  })
  const [reviewsOpen, setReviewsOpen] = useState(false)
  // Nota dos jogadores do RecompLauncher no cabeçalho (estrelas, nº de avaliações e "% recomendam").
  const feedback = useRecompFeedback(item.id)
  const score = feedback?.score ?? feedback?.allScore
  const game: GhostSearchResult = {
    ...withQueue(item),
    ...(score !== undefined
      ? {
          rating: (score / 20).toFixed(1),
          ratingCount: feedback?.current?.total || feedback?.total,
          recommendPercent: `${score}% dos jogadores`
        }
      : {})
  }
  const list = versions.length ? versions : [item]
  // Outros projetos do mesmo jogo e do mesmo console já instalados: ao instalar este, migrar ou manter os dois.
  // Projeto de outro console (ex.: Wii U ao lado de Switch) instala normalmente, com o seu próprio card.
  const sameConsoleInstalled = list
    .filter(
      (version) =>
        version.id !== item.id &&
        version.origin === item.origin &&
        Boolean(state.installed[version.id] || version.installed)
    )
    .map((version) => ({
      id: version.id,
      name: version.name,
      version: (state.installed[version.id] || version.installed)?.version
    }))
  const migratingFrom = state.migrations?.[item.id]
  const migratingFromName = migratingFrom
    ? list.find((version) => version.id === migratingFrom)?.name ||
      migratingFrom
    : undefined
  const otherSources = [
    ...list.filter((version) => version.id !== item.id).map(withQueue),
    ...(storeSources || [])
  ]

  return (
    <GameDetailsPanel
      game={game}
      // Jogo em destaque e o projeto recomp como subtítulo.
      title={`${item.game || item.name} - ${item.game ? item.name : ''}`.replace(
        / - $/,
        ''
      )}
      sources={[]}
      extraSources={otherSources}
      description={item.about?.summary || item.blurb || ''}
      onGameplay={onGameplay}
      onReadReviews={() => setReviewsOpen(true)}
      onSelectSource={(source) => {
        if (source.providerId === 'recomp')
          onSelectVersion(source.id.replace(/^recomp:/, ''))
        else onSelectStoreSource?.(source)
      }}
    >
      <div className="recompDetails">
        <div className="recompVersions">
          <div className="recompVersionsTitle">
            <FontAwesomeIcon icon={faLayerGroup} /> Versão selecionada{' '}
            {list.length > 1
              ? ` · ${list.length} versões de ${item.game || item.name} nas fontes acima`
              : ''}
            {folderActions && !(state.installed[item.id] || item.installed) && (
              <span className="recompVersionsFolderActions">
                {folderActions}
              </span>
            )}
          </div>
          {/* Só a versão do card escolhido em "Fontes disponíveis"; as outras ficam nos cards. */}
          {[item].map((version) => {
            const installed = state.installed[version.id] || version.installed
            return (
              <div
                role="button"
                tabIndex={0}
                key={version.id}
                className={`recompVersionRow${version.id === item.id ? ' selected' : ''}`}
                onClick={() => onSelectVersion(version.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ')
                    onSelectVersion(version.id)
                }}
                aria-pressed={version.id === item.id}
              >
                {state.jobs[version.id]?.position ? (
                  <QueueBadge
                    position={state.jobs[version.id].position!}
                    className="corner"
                  />
                ) : null}
                <img
                  src={version.icon || version.cover || fallbackImage}
                  alt=""
                  onError={(event) => {
                    event.currentTarget.src = fallbackImage
                  }}
                />
                <span className="recompVersionMain">
                  <span className="recompVersionName">
                    {version.name}
                    {version.playersApproval !== undefined && (
                      <span className="recompVersionApproval">
                        {version.playersApproval}%
                      </span>
                    )}
                    <ScanBadge scan={version.scan} />
                    {version.recommended && (
                      <span className="recompVersionBadge">Recomendada</span>
                    )}
                    {version.archived && (
                      <span className="recompVersionBadge archived">
                        Arquivado
                      </span>
                    )}
                    {installed && (
                      <span className="recompVersionBadge installed">
                        Instalada
                      </span>
                    )}
                  </span>
                  <span className="recompVersionAuthor">
                    {version.author || version.repo} · v{version.version}
                    {version.size ? ` · ${version.size}` : ''}
                  </span>
                  {version.highlights?.length ? (
                    <AutoScroll className="recompVersionHighlights">
                      {version.highlights.map(highlight).join(' · ')}
                    </AutoScroll>
                  ) : null}
                  {migratingFromName && (
                    <span
                      className="recompVersionMigrating"
                      title="Quando este projeto terminar de instalar, o antigo é removido (os saves dele ficam copiados em saves-migrados)"
                    >
                      Migrando de {migratingFromName}
                    </span>
                  )}
                  {/* Progresso e mensagens da instalação desta versão. */}
                  <RecompActions
                    item={version}
                    state={state}
                    busy={busy}
                    onAction={onAction}
                    part="status"
                  />
                </span>
                <span className="recompVersionDownloads">
                  <strong>{compact(version.downloads) || '—'}</strong>
                  <small>downloads</small>
                </span>
                {/* Instalar, escolher ROM, GitHub (e desinstalar) de cada versão, à direita. */}
                <span
                  className="recompVersionActions"
                  onClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => event.stopPropagation()}
                >
                  {/* Escolher o HD na mesma linha do Instalar; só antes de instalar (depois a pasta é a do jogo). */}
                  {installDestination &&
                    !installed &&
                    ['done', 'error', undefined].includes(
                      state.jobs[version.id]?.status
                    ) &&
                    installDestination(sameConsoleInstalled.length > 0)}
                  <RecompActions
                    item={version}
                    state={state}
                    busy={busy}
                    onAction={onAction}
                    part="buttons"
                    sameConsoleInstalled={sameConsoleInstalled}
                  />
                </span>
              </div>
            )
          })}
        </div>

        <div className="recompDetailsInstall">
          {!item.installed && <RomFolderTip dismissible />}
          <RomLine item={item} onClear={() => onAction('clearRom', item.id)} />
          <RecompContentNotice
            item={item}
            busy={
              busy ||
              !['done', 'error', undefined].includes(
                state.jobs[item.id]?.status
              )
            }
            onReprepare={() => onAction('reapply', item.id)}
          />
          <RecompExtrasPanel item={item} />
        </div>

        {/* Avaliações dos jogadores e ficha do projeto, como no RecompLauncher. */}
        <RecompInfo
          item={item}
          feedback={feedback}
          reviewsOpen={reviewsOpen}
          onCloseReviews={() => setReviewsOpen(false)}
        />

        {item.features && item.features.length > 0 && (
          <details className="recompFeatures">
            <summary>Recursos do projeto (do desenvolvedor, em inglês)</summary>
            <ul>
              {item.features.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </GameDetailsPanel>
  )
}
