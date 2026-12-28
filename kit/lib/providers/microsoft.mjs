// Microsoft 365 (@softeria/ms-365-mcp-server): one connector per address (manifest `account.env`:
// MS365_MCP_EXPECTED_USERNAME), each with its own token cache, signed in with a device code by lib/login.mjs.
import { ms365SigninState } from '../signin.mjs'

/** Per-connector file paths, so sibling accounts never share or overwrite one cache. */
export function ms365Paths(name) {
  return {
    MS365_MCP_TOKEN_CACHE_PATH: `\${TASKDESK_KIT_HOME}/ms365/${name}/token-cache.json`,
    MS365_MCP_SELECTED_ACCOUNT_PATH: `\${TASKDESK_KIT_HOME}/ms365/${name}/selected-account.json`,
  }
}

export function planAdd(c, { name }) {
  c.env = { ...c.env, ...ms365Paths(name) }
  return c
}

export async function signIn(name, opts) {
  const { login } = await import('../login.mjs')
  return login(name, opts)
}

export const status = (name, c) => ms365SigninState(name, c)

/** How `taskdesk list` and `doctor` name its sign-in. */
export const LOGIN_TEXT = 'Microsoft login'
