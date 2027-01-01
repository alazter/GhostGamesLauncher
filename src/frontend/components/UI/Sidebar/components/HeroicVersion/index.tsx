import React, { useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import ContextProvider from 'frontend/state/ContextProvider'
import { ChangelogModal } from '../../../ChangelogModal'
import TourButton from 'frontend/components/Tour/TourButton'
import { SIDEBAR_TOUR_ID } from '../SidebarTour'
import './index.scss'
import UpdatePopupModal from 'frontend/components/UI/UpdatePopupModal'
import { Release } from 'common/types'

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000

const storage = window.localStorage
const lastVersion = storage.getItem('last_version')?.replaceAll('"', '')

export default React.memo(function HeroicVersion() {
  const { t } = useTranslation()
  const [heroicVersion, setHeroicVersion] = useState('')
  const [newReleases, setNewReleases] = useState<Release[]>()
  const [showChangelogModal, setShowChangelogModal] = useState(true)
  const [showChangelogModalOnClick, setShowChangelogModalOnClick] =
    useState(false)
  const [updateToPrompt, setUpdateToPrompt] = useState<Release | null>(null)
  const lastPromptedTag = useRef<string>()

  const { hideChangelogsOnStartup, lastChangelogShown, setLastChangelogShown } =
    useContext(ContextProvider)

  useEffect(() => {
    void window.api.getHeroicVersion().then((version) => {
      if (version !== lastVersion) {
        window.api.logInfo('Updated to a new version, cleaaning up the cache.')
        window.api.clearCache(false, true)
      }
      storage.setItem('last_version', JSON.stringify(version))
      setHeroicVersion(version)
    })
  }, [])

  useEffect(() => {
    const checkForUpdates = () => {
      window.api
        .getLatestReleases()
        .then((releases) => {
          // Uma falha momentânea devolve lista vazia: mantém o aviso já exibido
          setNewReleases((current) => (releases.length ? releases : current))
        })
        .catch((error) => {
          console.error('Failed to get latest releases:', error)
        })
    }

    checkForUpdates()
    // O Ghost costuma ficar aberto por dias na bandeja
    const interval = setInterval(checkForUpdates, UPDATE_CHECK_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [])

  useEffect(() => {
    if (!newReleases) return

    const newStable = newReleases.filter((r) => r.type === 'stable')[0]
    const newBeta = newReleases.filter((r) => r.type === 'beta')[0]
    const latestRelease = newStable || newBeta

    // "Depois" vale até sair outra versão
    if (latestRelease && latestRelease.tag_name !== lastPromptedTag.current) {
      lastPromptedTag.current = latestRelease.tag_name
      setUpdateToPrompt(latestRelease)
    }
  }, [newReleases])

  const newStable: Release | undefined = newReleases?.filter(
    (r) => r.type === 'stable'
  )[0]
  const newBeta: Release | undefined = newReleases?.filter(
    (r) => r.type === 'beta'
  )[0]
  const shouldShowUpdates = newBeta || newStable
  const latestRelease = newStable || newBeta

  const version = heroicVersion
    .replace('-beta', ' Beta')
    .replace('-alpha', ' Alpha')

  return (
    <div className="heroicVersionContainer" data-tour="sidebar-version">
      {((showChangelogModal &&
        !hideChangelogsOnStartup &&
        heroicVersion !== lastChangelogShown) ||
        showChangelogModalOnClick) && (
        <ChangelogModal
          dimissVersionCheck
          onUpdateFound={(release) => {
            setNewReleases([release])
            setUpdateToPrompt(release)
          }}
          onClose={() => {
            setShowChangelogModal(false)
            setShowChangelogModalOnClick(false)
            setLastChangelogShown(heroicVersion)
          }}
        />
      )}
      {updateToPrompt && (
        <UpdatePopupModal
          release={updateToPrompt}
          onClose={() => setUpdateToPrompt(null)}
        />
      )}
      <div className="heroicVersionWrapper">
        <span
          className="heroicVersion"
          role="link"
          title={
            shouldShowUpdates && latestRelease
              ? `${t('info.heroic.newReleases', 'Update Available!')} (${latestRelease.tag_name})`
              : t(
                  'info.heroic.click-to-see-changelog',
                  'Click to see changelog'
                )
          }
          onClick={() => {
            setShowChangelogModalOnClick((current) => !current)
          }}
        >
          <span className="heroicVersion__title">
            <span>{t('info.heroic.version', 'Heroic Version')}: </span>
          </span>
          <strong>{version}</strong>
          {shouldShowUpdates && <span className="update-badge-dot" />}
        </span>
        <TourButton tourId={SIDEBAR_TOUR_ID} className="sidebar-tour-button" />
      </div>
      {shouldShowUpdates && (
        <div className="heroicNewReleases">
          <span>{t('info.heroic.newReleases', 'Update Available!')}</span>
          {newStable && (
            <a
              title={newStable.tag_name}
              onClick={() => setUpdateToPrompt(newStable)}
            >
              {t('info.heroic.stable', 'Stable')} ({newStable.tag_name})
            </a>
          )}
          {newBeta && (
            <a
              title={newBeta.tag_name}
              onClick={() => setUpdateToPrompt(newBeta)}
            >
              {t('info.heroic.beta', 'Beta')} ({newBeta.tag_name})
            </a>
          )}
        </div>
      )}
    </div>
  )
})
