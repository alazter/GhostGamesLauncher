import { useEffect, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faLock } from '@fortawesome/free-solid-svg-icons'
import type {
  BackupCredentialsAction,
  BackupCredentialsState
} from 'common/types/plugins'

const MIN_PASSWORD = 12

/** Senha que protege as contas (TorBox, AnkerGames e TMDB) dentro do backup. */
export default function BackupCredentials({ refresh }: { refresh: unknown }) {
  const [state, setState] = useState<BackupCredentialsState>()
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()

  useEffect(() => {
    window.api
      .backupCredentialsState()
      .then(setState)
      .catch(() => undefined)
  }, [refresh])

  async function act(action: BackupCredentialsAction, success: string) {
    setBusy(true)
    setMessage(undefined)
    try {
      const result = await window.api.backupCredentialsAction(action)
      if (result.success) {
        setPassword('')
        setConfirmation('')
      }
      setMessage({
        ok: result.success,
        text: result.success ? success : result.error || 'Operação cancelada.'
      })
      setState(await window.api.backupCredentialsState())
    } catch {
      setMessage({ ok: false, text: 'Não foi possível concluir a operação.' })
    } finally {
      setBusy(false)
    }
  }

  if (!state) return null
  const mismatch = Boolean(confirmation) && confirmation !== password
  const canSave =
    password.length >= MIN_PASSWORD && password === confirmation && !busy

  const field = (
    id: string,
    label: string,
    value: string,
    change: (value: string) => void
  ) => (
    <label htmlFor={id} style={{ fontSize: '12px', color: '#cbd5e1' }}>
      {label}
      <input
        id={id}
        type="password"
        autoComplete="off"
        value={value}
        disabled={busy}
        onChange={(event) => change(event.target.value)}
        style={{
          display: 'block',
          width: '100%',
          marginTop: '4px',
          padding: '8px 10px',
          borderRadius: '6px',
          backgroundColor: '#141418',
          color: '#fff',
          border: '1px solid rgba(255, 255, 255, 0.15)'
        }}
      />
    </label>
  )
  const text = { margin: 0, fontSize: '13px', color: '#cbd5e1' }
  const button = { fontSize: '13px', padding: '8px 16px', borderRadius: '6px' }

  return (
    <section
      aria-label="Proteção das contas no backup"
      style={{
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px'
      }}
    >
      <h4 style={{ margin: 0, fontSize: '15px', color: '#fff' }}>
        <FontAwesomeIcon
          icon={faLock}
          style={{ color: '#00e5ff', marginRight: '8px' }}
        />
        Contas no backup (TorBox, AnkerGames e TMDB)
      </h4>
      {!state.available ? (
        <p style={text}>
          O armazenamento criptografado do sistema está indisponível. As contas
          não entram no backup.
        </p>
      ) : state.locked ? (
        <>
          <p style={text}>
            O backup restaurado trouxe suas contas. Digite a senha do backup
            para conectá-las.
          </p>
          {field(
            'backup-unlock-password',
            'Senha do backup',
            password,
            setPassword
          )}
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="button is-secondary"
              style={button}
              disabled={busy || !password}
              onClick={() =>
                void act({ type: 'unlock', password }, 'Contas restauradas.')
              }
            >
              {busy ? 'Abrindo…' : 'Conectar contas'}
            </button>
            <button
              type="button"
              className="button is-secondary"
              style={button}
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    'Descartar as contas deste backup? O próximo envio também as remove da nuvem.'
                  )
                )
                  void act({ type: 'discard' }, 'Contas do backup descartadas.')
              }}
            >
              Descartar
            </button>
          </div>
        </>
      ) : (
        <>
          <p style={text}>
            {state.passwordSet
              ? 'Proteção ativa: as contas entram nos próximos backups criptografadas com a sua senha.'
              : 'Crie uma senha para incluir as contas no backup. Sem ela, as contas ficam só neste PC.'}{' '}
            O Ghost não consegue recuperar esta senha. Se esquecê-la, será
            preciso conectar as contas de novo.
          </p>
          {field(
            'backup-password',
            `${state.passwordSet ? 'Nova senha' : 'Senha do backup'} (mínimo de ${MIN_PASSWORD} caracteres)`,
            password,
            setPassword
          )}
          {field(
            'backup-password-confirm',
            'Repita a senha',
            confirmation,
            setConfirmation
          )}
          {mismatch && (
            <p role="alert" style={{ ...text, color: '#ff8080' }}>
              As senhas não são iguais.
            </p>
          )}
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="button is-secondary"
              style={button}
              disabled={!canSave}
              onClick={() =>
                void act(
                  { type: 'set-password', password },
                  'Senha salva. As contas entram no próximo backup.'
                )
              }
            >
              {state.passwordSet ? 'Trocar senha' : 'Proteger contas'}
            </button>
            {state.passwordSet && (
              <button
                type="button"
                className="button is-secondary"
                style={button}
                disabled={busy}
                onClick={() =>
                  void act(
                    { type: 'remove-password' },
                    'As contas não entram mais nos próximos backups.'
                  )
                }
              >
                Remover do backup
              </button>
            )}
          </div>
        </>
      )}
      {message && (
        <p
          role="status"
          style={{ ...text, color: message.ok ? '#00e5ff' : '#ff8080' }}
        >
          {message.text}
        </p>
      )}
    </section>
  )
}
