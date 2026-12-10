import React, { useContext, useEffect, useState } from 'react'
import './index.scss'
import Runner from './components/Runner'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import EpicLogo from 'frontend/assets/epic-logo.svg?react'
import GOGLogo from 'frontend/assets/gog-logo.svg?react'
import HeroicLogo from 'frontend/assets/heroic-icon.svg?react'
import AmazonLogo from 'frontend/assets/amazon-logo.svg?react'
import ZoomLogo from 'frontend/assets/zoom-logo.svg?react'
import SteamLogo from 'frontend/assets/steam-logo.svg?react'

import { LanguageSelector, UpdateComponent } from '../../components/UI'
import { FlagPosition } from '../../components/UI/LanguageSelector'
import SIDLogin from './components/SIDLogin'
import SteamConfigModal from './components/SteamConfigModal'
import ConnectedAccounts from './components/ConnectedAccounts'
import ContextProvider from '../../state/ContextProvider'
import { useAwaited } from '../../hooks/useAwaited'
import { nileConfigStore } from '../../helpers/electronStores'
import { hasHelp } from 'frontend/hooks/hasHelp'

export const epicLoginPath = '/loginweb/legendary'
export const gogLoginPath = '/loginweb/gog'
export const amazonLoginPath = '/loginweb/nile'
export const zoomLoginPath = '/loginweb/zoom'

export default React.memo(function NewLogin() {
  const { epic, gog, amazon, zoom, steam, refreshLibrary } =
    useContext(ContextProvider)
  const { t } = useTranslation()

  hasHelp(
    'login',
    t('help.title.login', 'Login'),
    <p>{t('help.content.login', 'Log in into the different stores.')}</p>
  )

  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [showSidLogin, setShowSidLogin] = useState(false)
  const [showSteamModal, setShowSteamModal] = useState(false)
  const [isEpicLoggedIn, setIsEpicLoggedIn] = useState(Boolean(epic.username))
  const [isGogLoggedIn, setIsGogLoggedIn] = useState(Boolean(gog.username))
  const [isAmazonLoggedIn, setIsAmazonLoggedIn] = useState(
    Boolean(amazon.user_id)
  )
  // Set by the backend only when Amazon rejected the saved credentials during
  // a sync; re-read whenever the Amazon library state changes.
  const [isAmazonSessionExpired, setIsAmazonSessionExpired] = useState(() =>
    Boolean(nileConfigStore.get('sessionExpired', false))
  )
  const [isZoomLoggedIn, setIsZoomLoggedIn] = useState(Boolean(zoom.username))
  const [isSteamLoggedIn, setIsSteamLoggedIn] = useState(
    Boolean(steam.username)
  )

  const systemInfo = useAwaited(window.api.systemInfo.get)

  let oldMac = false
  let oldMacMessage = ''
  if (systemInfo?.OS.platform === 'darwin') {
    const version = parseInt(systemInfo.OS.version.split('.')[0])
    if (version < 12) {
      oldMac = true
      oldMacMessage = t(
        'login.old-mac',
        'Your macOS version is {{version}}. macOS 12 or newer is required to log in.',
        { version: systemInfo.OS.version }
      )
    }
  }

  const loginMessage = t(
    'login.message',
    'Login with your platform. You can login to more than one platform at the same time.'
  )

  useEffect(() => {
    setLoading(false)
  }, [epic, gog])

  useEffect(() => {
    setIsEpicLoggedIn(Boolean(epic.username))
    setIsGogLoggedIn(Boolean(gog.username))
    setIsAmazonLoggedIn(Boolean(amazon.user_id))
    setIsZoomLoggedIn(Boolean(zoom.username))
    setIsSteamLoggedIn(Boolean(steam.username))
  }, [
    epic.username,
    gog.username,
    amazon.user_id,
    zoom.username,
    steam.username,
    t
  ])

  useEffect(() => {
    setIsAmazonSessionExpired(
      Boolean(amazon.user_id) &&
        Boolean(nileConfigStore.get('sessionExpired', false))
    )
  }, [amazon.user_id, amazon.library])

  async function reconnectAmazon() {
    // Nile refuses a new login while a user is stored, so drop the rejected
    // session first and go straight to the Amazon sign-in page.
    await window.api.logoutAmazon()
    nileConfigStore.delete('userData')
    setIsAmazonSessionExpired(false)
    navigate(amazonLoginPath)
  }

  async function handleLibraryClick() {
    await refreshLibrary({ runInBackground: false })
    navigate('/')
  }

  if (loading) {
    return <UpdateComponent />
  }

  return (
    <div className="loginPage">
      {showSidLogin && (
        <SIDLogin
          backdropClick={() => {
            setShowSidLogin(false)
          }}
        />
      )}
      {showSteamModal && (
        <SteamConfigModal
          isOpen={showSteamModal}
          onClose={() => setShowSteamModal(false)}
          onSync={async () => {
            await refreshLibrary({ fullRefresh: true, runInBackground: false })
            setShowSteamModal(false)
            navigate('/')
          }}
          username={steam.username}
          isLoggedIn={isSteamLoggedIn}
        />
      )}
      <div className="loginBackground"></div>

      <div className="loginContentWrapper">
        <div className="runnerList">
          <div className="runnerHeader">
            <HeroicLogo className="runnerHeaderIcon" />
            <div className="runnerHeaderText">
              <h1 className="title">Ghost</h1>
              <h2 className="subtitle">Games Launcher</h2>
            </div>

            {!loading && (
              <LanguageSelector
                flagPossition={FlagPosition.PREPEND}
                showWeblateLink={true}
              />
            )}
          </div>

          <p className="runnerMessage">{loginMessage}</p>
          {oldMac && <p className="disabledMessage">{oldMacMessage}</p>}

          <div className="runnerGroup">
            <Runner
              class="epic"
              buttonText={t('login.epic', 'Epic Games Login')}
              loginUrl={epicLoginPath}
              customLoginAction={() => {
                window.api.openLoginPage()
                setShowSidLogin(true)
              }}
              icon={() => <EpicLogo />}
              isLoggedIn={isEpicLoggedIn}
              user={epic.username}
              logoutAction={epic.logout}
              alternativeLoginAction={() => {
                window.api.openLoginPage()
                setShowSidLogin(true)
              }}
              disabled={oldMac}
            />
            <Runner
              class="gog"
              buttonText={t('login.gog', 'GOG Login')}
              icon={() => <GOGLogo />}
              loginUrl={gogLoginPath}
              isLoggedIn={isGogLoggedIn}
              user={gog.username}
              logoutAction={gog.logout}
              disabled={oldMac}
            />
            <Runner
              class="nile"
              buttonText={t('login.amazon', 'Amazon Login')}
              icon={() => <AmazonLogo />}
              loginUrl={amazonLoginPath}
              isLoggedIn={isAmazonLoggedIn}
              user={amazon.username || 'Unknown'}
              logoutAction={amazon.logout}
              warning={
                isAmazonSessionExpired
                  ? t('login.session_expired', 'Session expired')
                  : undefined
              }
              reconnectAction={reconnectAmazon}
              disabled={oldMac}
            />
            {zoom.enabled && (
              <Runner
                class="zoom"
                buttonText={t('login.zoom', 'Zoom Login')}
                icon={() => <ZoomLogo />}
                loginUrl={zoomLoginPath}
                isLoggedIn={isZoomLoggedIn}
                user={zoom.username}
                logoutAction={zoom.logout}
                disabled={oldMac}
              />
            )}
            <Runner
              class="steam"
              buttonText={t('login.steam', 'Conectar Conta Steam')}
              icon={() => <SteamLogo />}
              loginUrl=""
              customLoginAction={() => {
                setShowSteamModal(true)
              }}
              configAction={() => {
                setShowSteamModal(true)
              }}
              isLoggedIn={isSteamLoggedIn}
              user={steam.username}
              logoutAction={steam.logout}
              disabled={oldMac}
            />
            <ConnectedAccounts />
          </div>
        </div>
        <button
          onClick={async () => handleLibraryClick()}
          className="goToLibrary"
        >
          {t('button.go_to_library', 'Go to Library')}
        </button>
      </div>
    </div>
  )
})
