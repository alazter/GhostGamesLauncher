import { useContext, useEffect, useState } from 'react'
import { PathSelectionBox } from 'frontend/components/UI'
import ContextProvider from 'frontend/state/ContextProvider'
import type { GameInfo } from 'common/types'
import type { RecompState } from 'common/types/recomp'

const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

// Formatos que os recomps do RecompLauncher pedem (o backend confere a ROM contra o catálogo).
const ROM_FILTERS = [
  {
    name: 'ROM / imagem do jogo',
    extensions: [
      'nup',
      'xci',
      'nsp',
      'z64',
      'n64',
      'v64',
      'iso',
      'bin',
      'cue',
      'chd',
      'wbfs',
      'rvz',
      'gcm',
      'xex',
      'sfc',
      'smc',
      'gba',
      'nds',
      'zip',
      '7z'
    ]
  },
  { name: 'Todos os arquivos', extensions: ['*'] }
]

/**
 * Caminho da ROM do jogo, logo abaixo de "Selecionar executável" e no mesmo estilo. Hoje vale para os
 * recomps do RecompLauncher; o mesmo campo serve depois para jogos de emulador, Switch e arcade.
 * Trocar a ROM (ou "Reconfigurar") refaz a preparação do recomp com a ROM nova.
 */
export default function GameRomField({ game }: { game: GameInfo }) {
  const recompId = game.install?.recompId
  const { showDialogModal } = useContext(ContextProvider)
  const [state, setState] = useState<RecompState>()

  useEffect(() => {
    if (!recompId) return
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
  }, [recompId])

  if (!recompId) return null

  const installed = state?.installed[recompId]
  const job = state?.jobs[recompId]
  const busy = Boolean(job && !['done', 'error'].includes(job.status))
  const rom = installed?.rom || state?.settings.manualRoms[recompId] || ''

  const fail = (error: unknown) =>
    showDialogModal({
      title: 'ROM do jogo',
      message: errorText(error),
      buttons: [{ text: 'OK', onClick: () => {} }],
      type: 'ERROR'
    })

  const apply = (path: string) => {
    if (!path || path === rom) return
    showDialogModal({
      title: 'Trocar a ROM do jogo?',
      message: `${
        rom
          ? 'O Ghost já tem uma ROM vinculada a este jogo. Só troque se a ROM foi atualizada ou se você sabe que a nova é a certa.\n\n'
          : ''
      }O recomp vai ser reconfigurado (recompilado) com:\n${path}`,
      buttons: [
        {
          text: 'Trocar e reconfigurar',
          onClick: () => {
            window.api.recompSetRom(recompId, path).then(setState).catch(fail)
          }
        },
        { text: 'Cancelar', onClick: () => {} }
      ],
      type: 'MESSAGE'
    })
  }

  const reconfigure = () =>
    showDialogModal({
      title: 'Reconfigurar o recomp?',
      message:
        'O Ghost procura a ROM de novo (útil se você atualizou a ROM) e refaz a preparação do jogo. Saves e configurações do recomp são mantidos.',
      buttons: [
        {
          text: 'Reconfigurar',
          onClick: () => {
            window.api.recompReapply(recompId).then(setState).catch(fail)
          }
        },
        { text: 'Cancelar', onClick: () => {} }
      ],
      type: 'MESSAGE'
    })

  return (
    <div style={{ gridColumn: '1 / -1', marginTop: '12px' }}>
      <label
        htmlFor="game-rom-inline"
        style={{
          display: 'block',
          marginBottom: '4px',
          fontSize: 'var(--text-md)',
          fontWeight: 'normal',
          color: 'var(--text-secondary)',
          textAlign: 'left'
        }}
      >
        ROM do jogo
        {busy && job?.message ? (
          <span style={{ color: 'var(--text-tertiary, #9aa4b2)' }}>
            {' '}
            · {job.message}
          </span>
        ) : null}
      </label>
      <PathSelectionBox
        type="file"
        htmlId="game-rom-inline"
        path={rom}
        onPathChange={apply}
        placeholder="Nenhuma ROM vinculada: escolha o arquivo da ROM"
        pathDialogTitle="Escolher a ROM do jogo"
        pathDialogDefaultPath={rom || state?.settings.romsDirectory || ''}
        pathDialogFilters={ROM_FILTERS}
        noDeleteButton
        openFolderOnClick
        disabled={busy}
      />
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button
          type="button"
          className="button is-secondary is-small"
          style={{ marginTop: '8px' }}
          onClick={reconfigure}
          disabled={busy || !installed}
          title="Procura a ROM de novo e refaz a preparação do recomp"
        >
          {busy ? 'Reconfigurando…' : 'Reconfigurar'}
        </button>
      </div>
    </div>
  )
}
