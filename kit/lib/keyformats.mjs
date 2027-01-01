// The known formats of keys and tokens, by their prefix: the one list for every check that looks for a key in a
// text. The service's mask (server/secretmask.ts: tool calls, handovers, stderr tails, the sign-in log, bug reports)
// hides them, the memory store (memstore.mjs secretIn, also the clipboard's check) refuses them and the private scan
// (privatescan.mjs) keeps them out of the repo. A format added here counts in all three. Pure, no dependencies.
//
// Each format has two lengths. `any`: the fewest characters after the prefix that are still hidden when a text is
// masked (a key cut short in a log is still a key). `whole`: the length of a real key, for the checks that refuse or
// report one, where a placeholder in docs or code ("sk-ant-…", "ghp_xxx") must pass.

const format = (what, prefix, body, any, whole) => ({
  what,
  any: `${prefix}${body}{${any},}`,
  whole: `${prefix}${body}{${whole},}`,
})

/** Most specific first: the first format that matches names the key. */
export const KEY_FORMATS = [
  format('an API key', String.raw`\bsk-ant-`, String.raw`[\w-]`, 1, 30), // Anthropic
  format('an API key', String.raw`\bsk-or-`, String.raw`[\w-]`, 1, 30), // OpenRouter
  // OpenAI's project, service-account and admin keys: their sub-prefix names them, no digit needed.
  format('an API key', String.raw`\bsk-(?:proj|svcacct|admin)-`, String.raw`[\w-]`, 1, 40),
  // OpenAI's older keys and the many that copy its sk- (DeepSeek, Moonshot, a LiteLLM proxy's 22 characters). A real
  // key has a digit or a capital letter early on (random base64url without either in 40 characters: about 1e-13),
  // words joined by hyphens in prose ("sk-learn-style-estimators") are lower case. Not sk-ant- and sk-or-: their own
  // lengths above count.
  format('an API key', String.raw`\bsk-(?!ant-|or-)(?=[\w-]{0,40}[\dA-Z])`, String.raw`[\w-]`, 20, 20),
  format('an API key', String.raw`\bgsk_`, '[A-Za-z0-9]', 20, 20), // Groq
  format('an API key', String.raw`\bxai-`, '[A-Za-z0-9]', 20, 20), // xAI (Grok)
  format('an API key', String.raw`\bhf_`, '[A-Za-z0-9]', 20, 30), // Hugging Face
  format('a Stripe key', String.raw`\b[sr]k_(?:live|test)_`, '[A-Za-z0-9]', 20, 20),
  format('a GitHub token', String.raw`\bgh[pousr]_`, '[A-Za-z0-9]', 20, 36),
  format('a GitHub token', String.raw`\bgithub_pat_`, String.raw`\w`, 20, 50),
  format('a GitLab token', String.raw`\bglpat-`, String.raw`[\w-]`, 20, 20),
  format('a Linear key', String.raw`\blin_api_`, '[A-Za-z0-9]', 20, 30),
  format('a HubSpot token', String.raw`\bpat-(?:na|eu)\d-`, String.raw`[\w-]`, 20, 30),
  // A Slack token has digits after its first hyphen (xoxb-1234-…, xoxe-1-…), a word like "xoxo-hugs" has none. The
  // mask needs only the first digit, so a token cut before its second hyphen ("xoxb-1234567" at a log's cut) is still
  // hidden; a whole token has its digits and the next hyphen.
  {
    what: 'a Slack token',
    any: String.raw`\bxox[abeposr]-(?=\d)[\w-]{1,}`,
    whole: String.raw`\bxox[abeposr]-(?=\d+-)[\w-]{10,}`,
  },
  format('a Slack token', String.raw`\bxapp-\d-`, String.raw`[\w-]`, 1, 10), // app-level, as Messenger apps ask for it
  { what: 'an AWS key', any: String.raw`\b(?:AKIA|ASIA)[0-9A-Z]{16}\b`, whole: String.raw`\b(?:AKIA|ASIA)[0-9A-Z]{16}\b` },
  format('a Google API key', String.raw`\bAIza`, String.raw`[\w-]`, 30, 35),
  // Google's OAuth access and refresh tokens run past a hundred characters.
  format('a Google token', String.raw`\bya29\.`, String.raw`[\w.-]`, 10, 60),
  // A Google refresh token ("1//0g…") starts with a digit, so not at a word's edge: after neither a letter nor a slash.
  format('a Google token', String.raw`(?<![\w/])1\/\/`, String.raw`[\w.-]`, 10, 60),
  // A JWT starts where no letter is before it, a hyphen may be ("x-eyJ…", "key=x-eyJ…"). Its header is short, so the
  // head up to the first dot is at most 1024 characters: from every "eyJ" inside a run of "eyJ-eyJ-…" the scan stops
  // there instead of running to the end of the run again (quadratic on tool output).
  {
    what: 'a token (JWT)',
    any: String.raw`(?<!\w)eyJ[\w-]{8,1024}\.[\w-]{8,}\.[\w-]*`,
    whole: String.raw`(?<!\w)eyJ[\w-]{10,1024}\.eyJ[\w-]{10,}\.[\w-]{10,}`,
  },
  format('a 1Password token', String.raw`\bops_`, String.raw`[\w+/=.-]`, 40, 40), // base64 inside
  { what: 'an npm token', any: String.raw`\bnpm_[A-Za-z0-9]{36}\b`, whole: String.raw`\bnpm_[A-Za-z0-9]{36}\b` },
]

/** The first line of a private key block (PEM, OpenSSH). */
export const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/

/** One pattern for every format: `any` to mask (cut keys too), `whole` to find real keys only. */
export function keyPattern(length, flags = 'g') {
  return new RegExp(KEY_FORMATS.map((f) => f[length]).join('|'), flags)
}

const WHOLE = KEY_FORMATS.map((f) => ({ what: f.what, re: new RegExp(f.whole) }))

/** What kind of key a text holds ("a GitHub token"), by the whole formats; null: none. */
export function keyIn(text) {
  return WHOLE.find((f) => f.re.test(text))?.what ?? null
}
