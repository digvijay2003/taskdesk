// GitHub: one connector per person (`github`), on the Dreamshift GitHub App's sign-in (lib/github.mjs), never a key of
// its own. Adding it adopts that sign-in; without one it says how to sign in first.
import { CONNECTOR_NAME, githubCommand, loadToken } from '../github.mjs'

export function planAdd(c) {
  return c
}

/** Makes the `github` connector from the app's sign-in. plan: what it would do, nothing saved. */
export async function add({ plan = false, quiet = false } = {}) {
  if (plan) return { name: CONNECTOR_NAME, kind: 'account', keys: [], vars: [], missing: { keys: [], vars: [] } }
  if (!loadToken()) throw new Error('Sign in first: taskdesk github login (it adds the github connector).')
  const { adoptGithubConnector } = await import('../connectors.mjs')
  adoptGithubConnector()
  if (!quiet) console.log('GitHub connector "github" uses your Dreamshift GitHub App sign-in (only the repositories you picked).')
  return CONNECTOR_NAME
}

export const signIn = (_name, opts = {}) => githubCommand('login', opts)

export const status = () => ({ signedIn: Boolean(loadToken()) })

/** How `taskdesk list` and `doctor` name its sign-in. */
export const LOGIN_TEXT = 'GitHub sign-in'
