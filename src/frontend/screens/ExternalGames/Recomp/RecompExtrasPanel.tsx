import { useCallback, useEffect, useState } from 'react'
import i18next from 'i18next'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faExternalLinkAlt,
  faFolderOpen,
  faPuzzlePiece,
  faFileImport
} from '@fortawesome/free-solid-svg-icons'
import type { RecompExtras, RecompListItem } from 'common/types/recomp'
import { contentStatus } from './contentStatus'
import { contentFactLines, mergeContentFacts } from 'common/recompContentFacts'

const TEXT = {
  pt: {
    title: 'Extras e mods',
    update: 'Atualização',
    dlc: 'DLC',
    dlss: 'DLSS',
    mods: 'Mods',
    available: (n: number) => `${n} disponíve${n === 1 ? 'l' : 'is'}`,
    installedN: (n: number) => `${n} instalado${n === 1 ? '' : 's'}`,
    none: 'nenhum',
    notUsed: 'não usa',
    dlssOk: (v?: string) =>
      `NVIDIA DLSS${v ? ` ${v}` : ''} instalado (GitHub oficial da NVIDIA, assinatura conferida).`,
    dlssPending:
      'O Ghost baixa o NVIDIA DLSS do GitHub oficial da NVIDIA na próxima preparação ("Preparar de novo").',
    dlssNoGpu:
      'Este recomp usa NVIDIA DLSS, mas o PC não tem placa NVIDIA RTX: ele roda sem.',
    dlssOff: 'NVIDIA DLSS desligado nas Pastas do Recomp.',
    ownManager:
      'Este recomp tem gerenciador de mods próprio: abra o jogo e use a página de mods dele.',
    thirdParty:
      'Conteúdo de terceiros: confira antes de instalar. O Ghost nunca executa programas do pacote.',
    open: 'Abrir página',
    install: 'Instalar arquivo baixado',
    openFolder: 'Pasta de mods',
    noMods:
      'Nenhum mod da comunidade citado pelo recomp. Mods que você baixar vão na pasta de mods.',
    noFolder: 'Este recomp não tem pasta de mods.',
    by: 'por',
    cited: 'O projeto cita:',
    citedHelp: 'Tirado do texto do catálogo e do README do recomp.',
    compatible: 'funciona com a versão',
    installedTitle: 'Instalados',
    programs: 'contém programas (não executados)',
    loading: 'Carregando extras…',
    error: 'Não consegui ler os extras: '
  },
  en: {
    title: 'Extras and mods',
    update: 'Update',
    dlc: 'DLC',
    dlss: 'DLSS',
    mods: 'Mods',
    available: (n: number) => `${n} available`,
    installedN: (n: number) => `${n} installed`,
    none: 'none',
    notUsed: 'not used',
    dlssOk: (v?: string) =>
      `NVIDIA DLSS${v ? ` ${v}` : ''} installed (NVIDIA's official GitHub, signature checked).`,
    dlssPending:
      'Ghost downloads NVIDIA DLSS from NVIDIA\'s official GitHub on the next prepare ("Prepare again").',
    dlssNoGpu:
      'This recomp uses NVIDIA DLSS, but this PC has no NVIDIA RTX card: it runs without it.',
    dlssOff: 'NVIDIA DLSS is turned off in the Recomp folders.',
    ownManager:
      'This recomp has its own mod manager: open the game and use its mods page.',
    thirdParty:
      'Third-party content: check it before installing. Ghost never runs programs from the package.',
    open: 'Open page',
    install: 'Install downloaded file',
    openFolder: 'Mods folder',
    noMods:
      'No community mods cited by the recomp. Mods you download go in the mods folder.',
    noFolder: 'This recomp has no mods folder.',
    by: 'by',
    cited: 'The project mentions:',
    citedHelp: 'Taken from the catalog text and the recomp README.',
    compatible: 'works with version',
    installedTitle: 'Installed',
    programs: 'contains programs (not run)',
    loading: 'Loading extras…',
    error: 'Could not read the extras: '
  }
}

export const extrasText = (language = i18next.language || 'en') =>
  /^pt/i.test(language) ? TEXT.pt : TEXT.en

type Mark = 'ok' | 'missing' | 'none'

/** Linha "Atualização ✓ / DLC ✓ / DLSS ✓ / Mods: 2 disponíveis" de um recomp instalado. */
export function extrasSummary(
  item: RecompListItem,
  extras: RecompExtras | undefined,
  text = extrasText()
): Array<{ label: string; mark: Mark; value?: string }> {
  const status = contentStatus(item)
  const lines = status?.lines || []
  const of = (kind: 'update' | 'dlc'): Mark => {
    const mine = lines.filter((line) => line.need.kind === kind)
    if (!mine.length) return 'none'
    return mine.some((line) => line.state === 'found') ? 'ok' : 'missing'
  }
  const dlss: Mark = !extras?.dlss.wanted
    ? 'none'
    : extras.dlss.applied
      ? 'ok'
      : 'missing'
  const community = extras?.community.length || 0
  const installed = extras?.installed.length || 0
  return [
    { label: text.update, mark: of('update') },
    { label: text.dlc, mark: of('dlc') },
    { label: text.dlss, mark: dlss },
    {
      label: text.mods,
      mark: installed ? 'ok' : 'none',
      value: installed
        ? text.installedN(installed)
        : community
          ? text.available(community)
          : extras?.modsFolders.length
            ? text.none
            : text.notUsed
    }
  ]
}

const SYMBOL: Record<Mark, string> = { ok: '✓', missing: '✗', none: '–' }

export default function RecompExtrasPanel({ item }: { item: RecompListItem }) {
  const text = extrasText()
  const [extras, setExtras] = useState<RecompExtras>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const load = useCallback(() => {
    window.api
      .recompExtras(item.id)
      .then((value) => {
        setExtras(value)
        setError('')
      })
      .catch((reason: Error) => setError(String(reason?.message || reason)))
  }, [item.id])
  useEffect(load, [
    load,
    item.installed?.prepared,
    item.installed?.mods?.length
  ])

  if (!item.installed) return null
  const install = async (source?: string) => {
    setBusy(source || 'manual')
    try {
      await window.api.recompInstallMod(item.id, source)
      load()
    } catch (reason) {
      setError(String((reason as Error)?.message || reason))
    } finally {
      setBusy('')
    }
  }
  const summary = extrasSummary(item, extras, text)
  const cited = contentFactLines(
    mergeContentFacts(item.contentFacts, item.readmeContentFacts)
  )
  return (
    <details className="recompExtras">
      <summary>
        <FontAwesomeIcon icon={faPuzzlePiece} /> {text.title}
        <span className="recompExtrasSummary">
          {summary.map((part) => (
            <span key={part.label} className={`recompExtrasMark ${part.mark}`}>
              {part.label} {part.value ? `: ${part.value}` : SYMBOL[part.mark]}
            </span>
          ))}
        </span>
      </summary>
      {!extras && !error && <p className="recompInfoMuted">{text.loading}</p>}
      {error && <p className="recompExtrasError">{text.error + error}</p>}
      {extras && (
        <div className="recompExtrasBody">
          {cited.length > 0 && (
            <p className="recompExtrasLine" title={text.citedHelp}>
              {text.cited} {cited.join(' · ')}
            </p>
          )}
          {extras.dlss.wanted && (
            <p
              className={`recompExtrasLine ${extras.dlss.applied ? 'ok' : ''}`}
            >
              {!extras.dlss.enabled
                ? text.dlssOff
                : !extras.dlss.gpu
                  ? text.dlssNoGpu
                  : extras.dlss.applied
                    ? text.dlssOk(extras.dlss.version)
                    : text.dlssPending}
            </p>
          )}
          {extras.ownManager && (
            <p className="recompExtrasLine" title={extras.ownManager}>
              {text.ownManager}
            </p>
          )}
          {extras.community.length > 0 ? (
            <>
              <p className="recompExtrasWarn">{text.thirdParty}</p>
              <ul className="recompExtrasList">
                {extras.community.map((mod) => (
                  <li key={mod.url} title={mod.note}>
                    <span className="recompExtrasName">
                      {mod.name}
                      {mod.author ? ` ${text.by} ${mod.author}` : ''}
                      <em>
                        {' '}
                        · {mod.site}
                        {mod.compatible
                          ? ` · ${text.compatible} ${mod.compatible}`
                          : ''}
                      </em>
                    </span>
                    <span className="recompExtrasButtons">
                      <button
                        className="recompExtrasBtn"
                        onClick={() => window.api.openExternalUrl(mod.url)}
                      >
                        <FontAwesomeIcon icon={faExternalLinkAlt} /> {text.open}
                      </button>
                      {extras.modsFolders.length > 0 && (
                        <button
                          className="recompExtrasBtn"
                          disabled={!!busy}
                          onClick={() => void install(mod.url)}
                        >
                          <FontAwesomeIcon icon={faFileImport} /> {text.install}
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="recompInfoMuted">
              {extras.modsFolders.length ? text.noMods : text.noFolder}
            </p>
          )}
          {extras.modsFolders.length > 0 && (
            <div className="recompExtrasButtons">
              <button
                className="recompExtrasBtn"
                disabled={!!busy}
                onClick={() => void install()}
              >
                <FontAwesomeIcon icon={faFileImport} /> {text.install}
              </button>
              <button
                className="recompExtrasBtn"
                onClick={() => window.api.openFolder(extras.modsFolders[0])}
              >
                <FontAwesomeIcon icon={faFolderOpen} /> {text.openFolder}
              </button>
            </div>
          )}
          {extras.installed.length > 0 && (
            <>
              <p className="recompExtrasLine ok">{text.installedTitle}</p>
              <ul className="recompExtrasList">
                {extras.installed.map((mod) => (
                  <li key={mod.folder} title={`SHA-256 ${mod.sha256}`}>
                    <span className="recompExtrasName">
                      {mod.name}
                      <em>
                        {' '}
                        · {(mod.size / 1048576).toFixed(1)} MB · SHA-256{' '}
                        {mod.sha256.slice(0, 12)}…
                        {mod.programs?.length ? ` · ${text.programs}` : ''}
                      </em>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </details>
  )
}
