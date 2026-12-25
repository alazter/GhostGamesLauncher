import axios from 'axios'
import { existsSync, readFileSync, unlinkSync } from 'graceful-fs'
import { logError, logInfo, LogPrefix, logWarning } from 'backend/logger'
import { GOGLoginData } from 'common/types'
import { configStore } from './electronStores'
import { isOnline } from '../../online_monitor'
import { GOGCredentials, UserData } from 'common/types/gog'
import { libraryManagerMap } from '../index'
import { clearCache } from 'backend/utils'
import { app, session } from 'electron'
import { gogdlAuthConfig } from './constants'

const GOG_CLIENT_ID = '46899977096215655'

/**
 * The session gogdl saved, while it is valid for at least 5 more minutes.
 * Starting gogdl just to read it unpacks ~20 MB to the temp folder.
 */
function readSavedCredentials():
  | { credentials: GOGCredentials; expiresAt: number }
  | undefined {
  try {
    const credentials = (
      JSON.parse(readFileSync(gogdlAuthConfig, 'utf-8')) as Record<
        string,
        (GOGCredentials & { loginTime?: number }) | undefined
      >
    )[GOG_CLIENT_ID]
    if (!credentials?.access_token || !credentials.loginTime) return undefined
    const expiresAt =
      (credentials.loginTime + credentials.expires_in - 300) * 1000
    return expiresAt > Date.now() ? { credentials, expiresAt } : undefined
  } catch {
    return undefined
  }
}

function authLogSanitizer(line: string) {
  try {
    const output = JSON.parse(line)
    output.access_token = '<redacted>'
    output.session_id = '<redacted>'
    output.refresh_token = '<redacted>'
    output.user_id = '<redacted>'
    return JSON.stringify(output) + '\n'
  } catch {
    return line
  }
}

export class GOGUser {
  static async login(
    code: string
    // TODO: Write types for this
  ): Promise<{
    status: 'done' | 'error'
    data?: UserData
  }> {
    logInfo('Logging using GOG credentials', LogPrefix.Gog)

    // Gets token from GOG basaed on authorization code
    const { stdout } = await libraryManagerMap['gog'].runRunnerCommand(
      ['auth', '--code', code],
      {
        abortId: 'gogdl-auth',
        logSanitizer: authLogSanitizer
      }
    )

    try {
      const data: GOGLoginData = JSON.parse(stdout.trim())
      if (data?.error) {
        return { status: 'error' }
      }
    } catch (err) {
      logError(
        `GOG login failed to parse std output from gogdl. stdout: ${stdout.trim()}, error ${err}`,
        LogPrefix.Gog
      )
      return { status: 'error' }
    }
    logInfo('Login Successful', LogPrefix.Gog)
    configStore.set('isLoggedIn', true)
    const userDetails = await this.getUserDetails()
    return { status: 'done', data: userDetails }
  }

  public static async getUserDetails(): Promise<UserData | undefined> {
    if (!isOnline()) {
      logError('Unable to login information, Heroic offline', LogPrefix.Gog)
      return
    }
    logInfo('Checking if login is valid', LogPrefix.Gog)
    if (!this.isLoggedIn()) {
      logWarning('User is not logged in', LogPrefix.Gog)
      return
    }
    const user = await this.getCredentials()
    if (!user) {
      logError("No credentials, can't get login information", LogPrefix.Gog)
      return
    }
    const response = await axios
      .get(`https://users.gog.com/users/${user.user_id}`, {
        headers: {
          Authorization: `Bearer ${user.access_token}`,
          'User-Agent': `HeroicGamesLauncher/${app.getVersion()}`
        }
      })
      .catch((error) => {
        logError(['Error getting login information', error], LogPrefix.Gog)
      })

    if (!response) {
      return
    }

    const data: UserData = response.data

    configStore.set('userData', data)
    logInfo('Saved username to config file', LogPrefix.Gog)

    return data
  }

  private static cachedCredentials?: GOGCredentials
  private static credentialsExpiresAt = 0

  /**
   * Loads user credentials from config
   * if needed refreshes token and returns new credentials
   * @returns user credentials
   */
  public static async getCredentials(): Promise<GOGCredentials | undefined> {
    if (!isOnline()) {
      logWarning('Unable to get credentials - app is offline', {
        prefix: LogPrefix.Gog
      })
      return
    }

    const now = Date.now()
    if (this.cachedCredentials && now < this.credentialsExpiresAt) {
      return this.cachedCredentials
    }

    const saved = readSavedCredentials()
    if (saved) {
      this.cachedCredentials = saved.credentials
      this.credentialsExpiresAt = saved.expiresAt
      return saved.credentials
    }

    const { stdout } = await libraryManagerMap['gog'].runRunnerCommand(
      ['auth'],
      {
        abortId: 'gogdl-get-credentials',
        logSanitizer: authLogSanitizer,
        directSpawn: true
      }
    )
    try {
      const parsed = JSON.parse(stdout) as GOGCredentials | undefined
      if (parsed) {
        this.cachedCredentials = parsed
        // Token typically valid for 3600 seconds; cache for 50 minutes
        const ttlSec = parsed.expires_in
          ? Math.max(300, parsed.expires_in - 300)
          : 3000
        this.credentialsExpiresAt = now + ttlSec * 1000
      }
      return parsed
    } catch (error) {
      logError(['Error getting GOG credentials:', error])
      return undefined
    }
  }

  public static logout() {
    this.cachedCredentials = undefined
    this.credentialsExpiresAt = 0
    clearCache('gog')
    configStore.clear()
    if (existsSync(gogdlAuthConfig)) {
      unlinkSync(gogdlAuthConfig)
    }
    const ses = session.fromPartition('persist:gog')
    ses.clearStorageData().catch(() => {})
    ses.clearCache().catch(() => {})
    ses.clearAuthCache().catch(() => {})
    logInfo('Logging user out', LogPrefix.Gog)
  }

  public static isLoggedIn() {
    return configStore.get_nodefault('isLoggedIn') || false
  }
}
