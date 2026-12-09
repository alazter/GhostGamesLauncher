import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import './index.css'

interface RunnerProps {
  loginUrl: string
  class: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  icon: any
  isLoggedIn: boolean
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  user: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  logoutAction: () => any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  alternativeLoginAction?: () => any
  customLoginAction?: () => void
  configAction?: () => void
  buttonText: string
  disabled: boolean
  // Shown under the user name when the saved session no longer works
  warning?: string
  // Offered next to Logout when `warning` is set
  reconnectAction?: () => void | Promise<void>
}

export default function Runner(props: RunnerProps) {
  const maxNameLength = 20
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [isLoggingOut, setIsLoggingOut] = useState(false)

  async function handleLogout() {
    setIsLoggingOut(true)
    await props.logoutAction()
    // FIXME: only delete local storage relate to one store, or only delete if logged out from both
    //window.localStorage.clear()
    setIsLoggingOut(false)
  }

  function handleLogin() {
    if (props.disabled) {
      return
    }

    if (props.customLoginAction) {
      props.customLoginAction()
      return
    }

    navigate(props.loginUrl)
  }

  function handleAltLogin() {
    if (props.disabled || !props.alternativeLoginAction) {
      return
    }

    props.alternativeLoginAction()
  }

  return (
    <>
      <div
        className={`runnerWrapper ${props.class} ${
          props.disabled ? 'disabled' : ''
        }`}
      >
        <div className={`runnerIcon ${props.class}`}>{props.icon()}</div>
        {props.isLoggedIn && (
          <div
            className="userData"
            onClick={() => {
              if (props.configAction) props.configAction()
            }}
            style={props.configAction ? { cursor: 'pointer' } : undefined}
            title={props.configAction ? 'Configurar Sincronização' : undefined}
          >
            <span>
              {String(props.user).slice(0, maxNameLength) +
                (String(props.user).length > maxNameLength ? '...' : '')}
            </span>
            {props.warning && (
              <span className="runnerWarning">{props.warning}</span>
            )}
          </div>
        )}
        <div className="runnerButtons">
          {!props.isLoggedIn ? (
            <div className="runnerLogin" onClick={() => handleLogin()}>
              {props.buttonText}
            </div>
          ) : isLoggingOut ? (
            <div className="runnerLogin logged">
              {t('userselector.logging_out', 'Logging out')}...
            </div>
          ) : (
            <>
              {props.warning && props.reconnectAction && (
                <div
                  className="runnerLogin reconnect"
                  onClick={() => {
                    if (!props.disabled) void props.reconnectAction?.()
                  }}
                >
                  {t('userselector.reconnect', 'Reconnect')}
                </div>
              )}
              <div
                className="runnerLogin logged"
                onClick={() => {
                  handleLogout()
                }}
              >
                {t('userselector.logout', 'Logout')}
              </div>
            </>
          )}
        </div>
      </div>
      {props.alternativeLoginAction && !props.isLoggedIn && (
        <div className={`runnerWrapper ${props.disabled ? 'disabled' : ''}`}>
          <div className="runnerIcon alternative">{props.icon()}</div>
          <div className="runnerButtons">
            <div
              onClick={() => handleAltLogin()}
              className="runnerLogin alternative"
            >
              {`${props.class} ${t(
                'login.alternative_method',
                'Alternative Login Method'
              )}`}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
