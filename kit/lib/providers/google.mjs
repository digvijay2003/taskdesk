// Google Workspace (workspace-mcp): one connector per Google address (manifest `account.env`: USER_GOOGLE_EMAIL), signed
// in through the browser by lib/login.mjs, its token file kept by lib/signin.mjs.
import { signinState } from '../signin.mjs'

export function planAdd(c) {
  return c
}

export async function signIn(name, opts) {
  const { login } = await import('../login.mjs')
  return login(name, opts)
}

export const status = (name, c) => signinState(name, c)

/** How `taskdesk list` and `doctor` name its sign-in. */
export const LOGIN_TEXT = 'Google login'
