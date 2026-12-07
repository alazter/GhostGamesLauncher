import axios from 'axios'
import { SGDBGame, SGDBGrid } from 'common/types'
import { app } from 'electron'

const SGDB_API_URL = 'https://www.steamgriddb.com/api/v2'

interface SGDBResponse<T> {
  success: boolean
  data: T
  errors?: string[]
}

const userAgent = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeroicGamesLauncher/${app.getVersion()}`

/**
 * Search for a game using autocomplete.
 * @param apiKey SteamGridDB API Key
 * @param query Game name query
 * @returns List of games found
 */
export async function searchGame(
  apiKey: string,
  query: string
): Promise<SGDBGame[]> {
  const response = await axios.get<SGDBResponse<SGDBGame[]>>(
    `${SGDB_API_URL}/search/autocomplete/${encodeURIComponent(query)}`,
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'User-Agent': userAgent
      }
    }
  )

  if (!response.data.success) {
    throw new Error(response.data.errors?.join(', ') || 'Search failed')
  }

  return response.data.data
}

/**
 * Get grids for a specific game.
 * @param apiKey SteamGridDB API Key
 * @param args Request arguments
 * @returns List of grids
 */
export async function getGrids(
  apiKey: string,
  args: {
    gameId: number
    dimensions?: string[]
    styles?: string[]
    types?: string[]
    nsfw?: string
    page?: number
  }
): Promise<SGDBGrid[]> {
  const params: Record<string, string> = {}
  if (args.dimensions && args.dimensions.length > 0) {
    params.dimensions = args.dimensions.join(',')
  }
  if (args.styles && args.styles.length > 0) {
    params.styles = args.styles.join(',')
  } else {
    params.styles = 'alternate,white_logo,material,no_logo'
  }
  const types =
    args.types && args.types.length > 0 ? args.types : ['static', 'animated']
  params.types = types.join(',')
  if (args.nsfw) {
    params.nsfw = args.nsfw
  }
  if (args.page !== undefined) {
    params.page = args.page.toString()
  }

  const response = await axios.get<SGDBResponse<SGDBGrid[]>>(
    `${SGDB_API_URL}/grids/game/${args.gameId}`,
    {
      params,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'User-Agent': userAgent
      }
    }
  )

  if (!response.data.success) {
    throw new Error(response.data.errors?.join(', ') || 'Failed to get grids')
  }

  const grids = response.data.data || []
  return grids.slice().sort((a: any, b: any) => {
    const scoreA = a.score ?? 0
    const scoreB = b.score ?? 0
    if (scoreB !== scoreA) return scoreB - scoreA
    const dimA = (a.width || 0) * (a.height || 0)
    const dimB = (b.width || 0) * (b.height || 0)
    return dimB - dimA
  })
}

/**
 * Get grids for a Steam game by Steam AppID directly.
 */
export async function getGridsBySteamAppId(
  apiKey: string,
  appId: string
): Promise<SGDBGrid[]> {
  try {
    const response = await axios.get<SGDBResponse<SGDBGrid[]>>(
      `${SGDB_API_URL}/grids/steam/${appId}`,
      {
        params: {
          dimensions: '600x900,342x482,660x930',
          styles: 'alternate,white_logo,material,no_logo'
        },
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': userAgent
        }
      }
    )

    if (
      response.data?.success &&
      response.data.data &&
      response.data.data.length > 0
    ) {
      const grids = response.data.data
      return grids.slice().sort((a: any, b: any) => {
        const scoreA = a.score ?? 0
        const scoreB = b.score ?? 0
        if (scoreB !== scoreA) return scoreB - scoreA
        const dimA = (a.width || 0) * (a.height || 0)
        const dimB = (b.width || 0) * (b.height || 0)
        return dimB - dimA
      })
    }
  } catch {}
  return []
}

/**
 * Get heroes (wide hero/cover art) for a specific game.
 */
export async function getHeroes(
  apiKey: string,
  args: {
    gameId: number
    dimensions?: string[]
    styles?: string[]
    types?: string[]
    nsfw?: string
    page?: number
  }
): Promise<SGDBGrid[]> {
  const params: Record<string, string> = {}
  if (args.dimensions && args.dimensions.length > 0) {
    params.dimensions = args.dimensions.join(',')
  }
  if (args.styles && args.styles.length > 0) {
    params.styles = args.styles.join(',')
  }
  const types =
    args.types && args.types.length > 0 ? args.types : ['static', 'animated']
  params.types = types.join(',')
  if (args.nsfw) {
    params.nsfw = args.nsfw
  }
  if (args.page !== undefined) {
    params.page = args.page.toString()
  }

  const response = await axios.get<SGDBResponse<SGDBGrid[]>>(
    `${SGDB_API_URL}/heroes/game/${args.gameId}`,
    {
      params,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'User-Agent': userAgent
      }
    }
  )

  if (!response.data.success) {
    throw new Error(response.data.errors?.join(', ') || 'Failed to get heroes')
  }

  return response.data.data
}
