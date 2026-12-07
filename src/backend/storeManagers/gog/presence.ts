import { app } from 'electron'
import { logError, logInfo, LogPrefix } from 'backend/logger'
import { axiosClient } from 'backend/utils'
import { GOGUser } from './user'
import { isOnline } from 'backend/online_monitor'
import { GlobalConfig } from 'backend/config'
import { backendEvents } from 'backend/backend_events'
import { callAbortController } from 'backend/utils/aborthandler/aborthandler'

interface PresencePayload {
  application_type: string
  force_update: boolean
  presence: 'online' | 'offline'
  version: string
  game_id?: string
}

let CURRENT_GAME = ''
let interval: NodeJS.Timeout | undefined

function setCurrentGame(game: string) {
  CURRENT_GAME = game
}

async function setPresence() {
  try {
    const { disablePlaytimeSync, disableGOGPresence } =
      GlobalConfig.get().getSettings()
    if (
      disableGOGPresence ||
      disablePlaytimeSync ||
      !GOGUser.isLoggedIn() ||
      !isOnline()
    )
      return
    const credentials = await GOGUser.getCredentials()
    if (!credentials) return

    if (!interval) {
      interval = setInterval(setPresence, 5 * 60 * 1000)
      interval.unref?.()
    }

    const payload: PresencePayload = {
      application_type: 'Heroic Games Launcher',
      force_update: false,
      presence: 'online',
      version: app.getVersion(),
      game_id: undefined
    }

    if (CURRENT_GAME !== '') {
      payload.game_id = CURRENT_GAME
    }

    const response = await axiosClient.post(
      `https://presence.gog.com/users/${credentials.user_id}/status`,
      payload,
      { headers: { Authorization: `Bearer ${credentials.access_token}` } }
    )
    if (response.status === 204) {
      logInfo('GOG presence set', LogPrefix.Gog)
    }
  } catch (e) {
    logError(['Failed to set gog presence', e], LogPrefix.Gog)
  }
}

async function deletePresence(force = false, signal?: AbortSignal) {
  if (interval) {
    clearInterval(interval)
    interval = undefined
  }
  const abort = () => callAbortController('gogdl-get-credentials')
  signal?.addEventListener('abort', abort, { once: true })
  try {
    signal?.throwIfAborted()
    const { disablePlaytimeSync, disableGOGPresence } =
      GlobalConfig.get().getSettings()
    if (
      disablePlaytimeSync ||
      (!force && disableGOGPresence) ||
      !GOGUser.isLoggedIn() ||
      !isOnline()
    )
      return
    const credentials = await GOGUser.getCredentials()
    signal?.throwIfAborted()
    if (!credentials) {
      return
    }
    const response = await axiosClient.delete(
      `https://presence.gog.com/users/${credentials.user_id}/status`,
      {
        headers: { Authorization: `Bearer ${credentials.access_token}` },
        signal
      }
    )
    if (response.status === 204) {
      logInfo('GOG presence deleted', LogPrefix.Gog)
    }
  } catch (e) {
    logError(['Failed to delete gog presence', e], LogPrefix.Gog)
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}

// React immediately when the user toggles GOG presence on/off in settings
backendEvents.on('settingChanged', ({ key, newValue }) => {
  if (key === 'disableGOGPresence') {
    if (newValue) {
      void deletePresence(true)
    } else {
      void setPresence()
    }
  }
})

export default {
  setCurrentGame,
  setPresence,
  deletePresence
}
