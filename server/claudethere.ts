// Claude Code on the person's computer, as the computer tells the server in its hello and stats (macchannel.ts): is it
// installed, is it signed in with a Claude account, and which one. The server offers "Use Claude from <computer>" on the
// AI-account screen only then (claudefromcomputer.ts). Read without a secret: only whether Claude Code's config
// (`~/.claude.json`, or `$CLAUDE_CONFIG_DIR/.claude.json`) names an account (`oauthAccount`), never its credentials.
// Used by the Mac's service (macagent.ts); the desktop app on Windows and Linux has the same rule in
// electron/computeragent.cjs (`claudeHere`), tested with the same cases.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isEmail } from '../kit/lib/mailaddr.mjs';

export type ClaudeThere = { cli: boolean; signedIn: boolean; email: string | null };

/** Claude Code's config file's text → signed in (an account named in it) and its email. Pure. */
export function claudeOfConfig(text: string | null, cli: boolean): ClaudeThere {
  let signedIn = false;
  let email: string | null = null;
  if (text) {
    try {
      const a = (JSON.parse(text) as { oauthAccount?: { emailAddress?: unknown; accountUuid?: unknown } | null })?.oauthAccount;
      if (a && typeof a === 'object' && (typeof a.accountUuid === 'string' || typeof a.emailAddress === 'string')) {
        signedIn = true;
        email = isEmail(a.emailAddress) ? a.emailAddress : null;
      }
    } catch {
      // not JSON (being written): not signed in as far as we know
    }
  }
  return { cli, signedIn: cli && signedIn, email: cli && signedIn ? email : null };
}

// COMPAT-UNTIL 2027-07-06: computers whose app sends no Claude Code state
/** What a computer sent (hello, stats), checked; null when it sent nothing usable (an older app). Pure. */
export function claudeThereOf(v: unknown): ClaudeThere | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as { cli?: unknown; signedIn?: unknown; email?: unknown };
  if (typeof o.cli !== 'boolean' || typeof o.signedIn !== 'boolean') return null;
  return { cli: o.cli, signedIn: o.cli && o.signedIn, email: o.cli && o.signedIn && isEmail(o.email) ? o.email : null };
}

/** Where Claude Code's config is (its own rule: CLAUDE_CONFIG_DIR, else the home folder). */
export const claudeConfigFile = (home = os.homedir(), env: NodeJS.ProcessEnv = process.env) => (env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(home, '.claude.json'));

let cache: { key: string; v: ClaudeThere } | null = null;
/** This computer (the Mac's service): reads the config only when it changed (it can be a few MB). */
export function claudeHere(home = os.homedir(), env: NodeJS.ProcessEnv = process.env): ClaudeThere {
  const dirs = [path.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', ...(env.PATH ?? '').split(path.delimiter)].filter(Boolean);
  const cli = dirs.some((d) => fs.existsSync(path.join(d, 'claude')));
  const file = claudeConfigFile(home, env);
  let key = `${cli}`;
  try {
    const st = fs.statSync(file);
    key += `:${st.mtimeMs}:${st.size}`;
  } catch {
    return { cli, signedIn: false, email: null };
  }
  if (cache?.key === key) return cache.v;
  let text: string | null = null;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    text = null;
  }
  const v = claudeOfConfig(text, cli);
  cache = { key, v };
  return v;
}
