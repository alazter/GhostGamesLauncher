import type { CSSProperties } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faCheck, faStar } from '@fortawesome/free-solid-svg-icons'
import type { GhostSearchResult } from 'common/types/plugins'
import ExternalStoreLogo from 'frontend/screens/DownloadManager/components/ExternalStoreLogo'
import { detailsVersion } from './gameDetailsMetadata'
import {
  CardExternalLink,
  gameSiteUrl
} from 'frontend/components/UI/CardLinkButtons'
import { ScanBadge } from './Recomp/RecompPanel'
import RecompPlatformLogo, {
  resolveRecompOriginAccent,
  resolveRecompOriginHue,
  resolveRecompOriginName
} from './Recomp/RecompPlatformLogo'
import { releasePostedDate, sortReleasesNewestFirst } from 'common/releaseOrder'
import {
  isConsolePlatform,
  platformFullName,
  platformLabel
} from 'common/externalPlatform'

function postedLabel(source: GhostSearchResult): string {
  const iso = releasePostedDate(source)
  if (!iso) return 'Postagem não informada'
  const [year, month, day] = iso.split('-')
  return `Postado em ${day}/${month}/${year.slice(-2)}`
}

type Props = {
  game: GhostSearchResult
  sources: GhostSearchResult[]
  loading?: boolean
  failed?: boolean
  onSelect: (source: GhostSearchResult) => void
}

export default function StoreSourceCards({
  game,
  sources,
  loading,
  failed,
  onSelect
}: Props) {
  // Da build mais nova (esquerda) para a mais antiga (direita).
  const stores = sortReleasesNewestFirst([
    ...new Map(
      [...sources, game].map((source) => [
        `${source.providerId}:${source.id}`,
        source
      ])
    ).values()
  ])

  return (
    <fieldset className="gdpSources">
      <legend>Fontes disponíveis para download</legend>
      {(loading || failed) && (
        <p className="gdpSourcesStatus" role="status">
          {loading
            ? 'Buscando o jogo nas outras lojas…'
            : 'Algumas lojas não responderam. As fontes já encontradas continuam disponíveis.'}
        </p>
      )}
      <div className="gdpSourcesGrid">
        {stores.map((source) => {
          const selected =
            source.providerId === game.providerId && source.id === game.id
          const isRecomp = source.providerId === 'recomp'
          const isRom = !isRecomp && isConsolePlatform(source.platform)
          return (
            <button
              type="button"
              className={`gdpButton gdpSourceCard${isRecomp ? ' recomp' : isRom ? ' rom' : ''}${source.sourceBadge ? ' featured' : ''}`}
              key={`${source.providerId}:${source.id}`}
              aria-pressed={selected}
              aria-label={`${source.providerName} · ${detailsVersion(source)}`}
              // Recomp: um tom de azul por console de origem (Switch, Wii U...), para separar projetos do mesmo jogo.
              style={
                isRecomp
                  ? ({
                      '--recomp-hue': resolveRecompOriginHue(
                        source.recompOrigin
                      )
                    } as CSSProperties)
                  : undefined
              }
              onClick={() => {
                if (!selected) onSelect(source)
              }}
            >
              <span className="gdpSourceHeading">
                <ExternalStoreLogo
                  name={source.providerName}
                  icon={source.providerIcon}
                  size={20}
                />
                <strong>{source.providerName}</strong>
                {source.queuePosition ? (
                  <span
                    className={`gdpQueueBadge${source.queuePosition === 1 ? ' active' : ''}`}
                    title={
                      source.queuePosition === 1
                        ? 'Instalando agora'
                        : `${source.queuePosition}º na fila de instalação`
                    }
                  >
                    {source.queuePosition}
                  </span>
                ) : null}
                <span className="gdpSourceIndicator" aria-hidden="true">
                  {selected && <FontAwesomeIcon icon={faCheck} />}
                </span>
              </span>
              {/* ROM de console: precisa de emulador, não é jogo de PC. */}
              {isConsolePlatform(source.platform) && (
                <span
                  className="gdpRomBadge"
                  title={`ROM / Pacote de ${platformFullName(source.platform)}: roda num emulador ou console, não é um jogo de PC`}
                >
                  ROM · {platformLabel(source.platform)}
                </span>
              )}
              {/* Recomp: jogo de PC nativo, que usa a ROM que você já tem. */}
              {source.providerId === 'recomp' && (
                <span className="gdpRecompCardBadges">
                  <span
                    className="gdpRomBadge recomp"
                    title="Recomp: port nativo para PC (Windows). Não é uma ROM; usa a ROM do seu jogo original"
                  >
                    RECOMP · PC nativo
                  </span>
                  {(source.recompOrigin || source.recompOriginName) && (
                    <span
                      className="gdpSourceOriginBadge"
                      style={
                        {
                          '--recomp-origin-accent': resolveRecompOriginAccent(
                            source.recompOrigin
                          )
                        } as CSSProperties
                      }
                      title={`Console original do recomp: ${resolveRecompOriginName(source.recompOrigin, source.recompOriginName)}`}
                    >
                      <RecompPlatformLogo
                        origin={source.recompOrigin}
                        originName={source.recompOriginName}
                        size={13}
                      />
                      <span>
                        {resolveRecompOriginName(
                          source.recompOrigin,
                          source.recompOriginName
                        )}
                      </span>
                    </span>
                  )}
                </span>
              )}
              {/* Selo "Seguro" do RecompLauncher (checagem antivírus do arquivo). */}
              {/* Projeto encerrado, pausado ou concluído (RecompLauncher): aviso já no card. */}
              {source.projectFlag && (
                <span
                  className={`recompFlag ${source.projectFlag.tone} onSource`}
                  title={source.projectFlag.title}
                >
                  {source.projectFlag.text}
                </span>
              )}
              {source.scanStatus && <ScanBadge scan={source.scanStatus} />}
              {source.sourceBadge && (
                <span className="gdpSourceBadge">
                  <FontAwesomeIcon icon={faStar} /> {source.sourceBadge}
                </span>
              )}
              <span className="gdpSourceVersion">{detailsVersion(source)}</span>
              <span className="gdpSourceSize">
                Download: {source.size || 'tamanho não informado'}
              </span>
              <span className="gdpSourceDate">{postedLabel(source)}</span>
              {/* Canto inferior esquerdo: abrir a página do jogo neste site, no navegador. */}
              {(gameSiteUrl(source) || source.cracker || source.uploader) && (
                <span className="gdpSourceCredits gdpSourceFooter">
                  <CardExternalLink
                    url={gameSiteUrl(source)}
                    siteName={isRecomp ? 'RecompLauncher' : source.providerName}
                  />
                  {(source.cracker || source.uploader) && (
                    <span>{source.cracker || `Por ${source.uploader}`}</span>
                  )}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}
