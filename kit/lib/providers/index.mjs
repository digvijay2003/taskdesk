// The three account providers (docs/connectors-catalog.md, "Sign-in kinds"): a manifest with auth.kind "account" names
// one in auth.provider, and the kit reaches its code only through this interface, never by a service's id:
//   planAdd(c, { name })   what the provider adds to a new connector (e.g. per-connector token paths); changes c
//   add({ plan, quiet })   only a provider that makes its connector itself (GitHub: the app's sign-in); else absent
//   signIn(name, opts)     signs the connector in now (a browser, a device code, a one-time code)
//   status(name, c)        { signedIn, … } without a network call
import * as google from './google.mjs'
import * as microsoft from './microsoft.mjs'
import * as github from './github.mjs'

const PROVIDERS = { google, microsoft, github }

/** The provider module of a manifest (auth.provider), or null. */
export const providerOf = m => (m?.auth?.kind === 'account' && Object.hasOwn(PROVIDERS, m.auth.provider) ? PROVIDERS[m.auth.provider] : null)
