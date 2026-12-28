// Which GitHub App the GitHub sign-in uses (lib/github.mjs): Dreamshift Agents by default, or a person's own app (slug +
// client ID, device flow on, no secret). Pure, no imports: the kit, the service and the web's Settings › Connectors › GitHub check
// a slug and a client ID with the same rule.

/** Dreamshift's own GitHub App, the default. */
export const DEFAULT_APP = Object.freeze({ slug: 'taskdesk-agents', clientId: 'Iv23liCzaDW1KPAl1QFJ' })

/** GitHub's page to install an app and pick its repositories. */
export const installUrl = (app = DEFAULT_APP) => `https://github.com/apps/${app.slug}/installations/new`

// GitHub App client IDs: `Iv1.` + 16 hex digits (older apps) or `Iv23` + 16 letters and digits. App slugs: lowercase
// letters, digits and single dashes, at most 34 characters (GitHub's limit for an app's name).
const CLIENT_ID = /^(?:Iv1\.[0-9a-f]{16}|Iv23[A-Za-z0-9]{16})$/
const SLUG = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,33}$/

/** Why an app's slug or client ID is not valid, or null when both are. */
export function appProblem(app) {
  const slug = String(app?.slug ?? '').trim()
  const clientId = String(app?.clientId ?? '').trim()
  if (!slug) return 'The app\'s slug is missing (the last part of github.com/apps/<slug>).'
  if (!SLUG.test(slug)) return 'The slug has only lowercase letters, digits and single dashes, like my-taskdesk-agents (the last part of github.com/apps/<slug>).'
  if (!clientId) return 'The client ID is missing (the app\'s settings page on GitHub shows it).'
  if (!CLIENT_ID.test(clientId)) {
    // The right start but not the rest: say what is wrong with it (a cut-off copy, a stray character).
    if (/^(?:Iv1\.|Iv23)/.test(clientId)) {
      if (clientId.length < 20) return 'That client ID is too short: a GitHub App\'s has 20 characters. Copy it again from the app\'s settings page on GitHub.'
      if (clientId.length > 20) return 'That client ID is too long: a GitHub App\'s has 20 characters. Copy it again from the app\'s settings page on GitHub.'
      return 'That client ID has a character a GitHub App\'s does not have. Copy it again from the app\'s settings page on GitHub.'
    }
    return 'That is not a GitHub App client ID: it starts with Iv1. or Iv23 (the app\'s settings page on GitHub shows it; not the app ID number).'
  }
  return null
}
