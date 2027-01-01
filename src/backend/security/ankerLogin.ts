import type { Cookie, Session } from 'electron'
import { isSourceUrl } from 'backend/plugins/sourceSettings'
import {
  readVault,
  updateVault,
  type AnkerLoginCookie
} from './credentialVault'

const ANKER_SOURCE_ID = 'com.ghost.ankergames-source'
const REMEMBER = /^remember_web_[a-f0-9]{40}$/
const SESSION = 'ankergames_session'
const guarded = new WeakSet<Session>()

const hostOf = (cookie: Cookie) => (cookie.domain || '').replace(/^\./, '')
const fromAnker = (cookie: Cookie) =>
  isSourceUrl(ANKER_SOURCE_ID, `https://${hostOf(cookie)}/`, true)

/** Aceita só o cookie de login do próprio AnkerGames, ainda válido. */
export function validAnkerLogin(value: unknown): AnkerLoginCookie[] {
  if (!Array.isArray(value)) return []
  return (value as Array<Partial<AnkerLoginCookie> | null>)
    .filter(
      (item): item is AnkerLoginCookie =>
        Boolean(item) &&
        typeof item!.name === 'string' &&
        REMEMBER.test(item!.name) &&
        typeof item!.value === 'string' &&
        item!.value.length > 0 &&
        item!.value.length <= 4096 &&
        !/[\s;]/.test(item!.value) &&
        typeof item!.host === 'string' &&
        isSourceUrl(ANKER_SOURCE_ID, `https://${item!.host}/`, true) &&
        typeof item!.expires === 'number' &&
        item!.expires > Date.now() / 1000
    )
    .slice(0, 4)
    .map(({ name, value, host, hostOnly, expires }) => ({
      name,
      value,
      host,
      hostOnly: hostOnly !== false,
      expires
    }))
}

export function savedAnkerLogin(): AnkerLoginCookie[] {
  return validAnkerLogin(readVault().anker)
}

/** Sem data de validade, o Chromium mantém o cookie só na memória. */
async function keepInMemory(target: Session, cookie: Cookie) {
  await target.cookies.set({
    url: `https://${hostOf(cookie)}/`,
    name: cookie.name,
    value: cookie.value,
    ...(cookie.hostOnly ? {} : { domain: hostOf(cookie) }),
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'lax'
  })
}

function guard(target: Session) {
  if (guarded.has(target)) return
  guarded.add(target)
  target.cookies.on('changed', (_event, cookie, cause, removed) => {
    if (!fromAnker(cookie)) return
    if (removed) {
      // O próprio site apagou o login (o usuário saiu da conta).
      if (cause === 'expired-overwrite' && REMEMBER.test(cookie.name))
        forgetAnkerLogin()
      return
    }
    // Os cookies do Electron ficam sem criptografia no disco: o login vai
    // para o cofre e a cópia do navegador passa a existir só na memória.
    if (!cookie.expirationDate) return
    if (REMEMBER.test(cookie.name))
      void captureAnkerLogin(target).catch(() => undefined)
    else if (cookie.name === SESSION && savedAnkerLogin().length)
      void keepInMemory(target, cookie).catch(() => undefined)
  })
}

/** Guarda no cofre o login feito na janela oficial. */
export async function captureAnkerLogin(target: Session): Promise<boolean> {
  const cookies = (await target.cookies.get({})).filter(fromAnker)
  const login = cookies.filter(
    (cookie) => REMEMBER.test(cookie.name) && cookie.expirationDate
  )
  if (login.length) {
    updateVault({
      anker: validAnkerLogin(
        login.map((cookie) => ({
          name: cookie.name,
          value: cookie.value,
          host: hostOf(cookie),
          hostOnly: cookie.hostOnly,
          expires: cookie.expirationDate
        }))
      )
    })
    for (const cookie of cookies)
      if (
        cookie.expirationDate &&
        (login.includes(cookie) || cookie.name === SESSION)
      )
        await keepInMemory(target, cookie)
    await target.cookies.flushStore()
  }
  return savedAnkerLogin().length > 0
}

/** Devolve o login do cofre ao navegador isolado do AnkerGames. */
export async function restoreAnkerLogin(target: Session): Promise<boolean> {
  guard(target)
  for (const item of savedAnkerLogin())
    await target.cookies.set({
      url: `https://${item.host}/`,
      name: item.name,
      value: item.value,
      ...(item.hostOnly ? {} : { domain: item.host }),
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'lax'
    })
  return captureAnkerLogin(target)
}

export function forgetAnkerLogin(): void {
  if (readVault().anker) updateVault({ anker: undefined })
}

/**
 * Uma sessão antiga, sem "lembrar", faria o site pular a tela de login e
 * nunca entregar o login durável.
 */
export async function dropTemporaryAnkerSession(target: Session) {
  if (savedAnkerLogin().length) return
  for (const cookie of await target.cookies.get({ name: SESSION }))
    if (fromAnker(cookie))
      await target.cookies.remove(`https://${hostOf(cookie)}/`, SESSION)
}

/** Marca "lembrar de mim" no formulário oficial; não lê e-mail nem senha. */
export const rememberAnkerLoginScript = `(() => {
  for (const input of document.querySelectorAll('form[action$="/login"] input[name="remember"]')) {
    if (input.type === 'checkbox') input.checked = true
    else input.value = 'on'
  }
})()`
