// What counts as a mail address: one rule for the app, the server and the kit (New mail and replies, a Claude account's
// email, a contact in a bug report, an account read from a config file). The phones keep the same rule with the same
// cases (web/mailaddr.cases.json: web/mailaddr.test.ts, MailAddressTests.swift, MailAddressTest.kt). Pure, no dependencies.

/** A plain address: something, an @, a domain with a dot; no spaces (also Unicode ones, listed so every
 *  platform's regex reads them the same), control characters or the characters that separate or quote addresses. */
const EMAIL = /^[^ @<>",;()\\[\]\u0000-\u001f\u007f-\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+@[^ @<>",;()\\[\]\u0000-\u001f\u007f-\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+\.[^ @<>",;()\\[\]\u0000-\u001f\u007f-\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$/

/** Whether `s` is one plain mail address (EMAIL, at most 254 characters as mail allows). */
export const isEmail = s => typeof s === 'string' && s.length <= 254 && EMAIL.test(s)

/** A git commit email (a person's git.email): git takes any text around one @ without spaces, commas or control
 *  characters, also user@host without a dot, so a person entry written before stays valid. */
export const GIT_EMAIL = /^[^\s,\u0000-\u001f\u007f]+@[^\s,\u0000-\u001f\u007f]+$/
