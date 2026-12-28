// The GitHub star prompt (web/StarPrompt.tsx): whether the person starred Dreamshift's repository, and the star itself,
// through the GitHub CLI login on this machine (`gh`), like T3 Code stars through the server's GitHub account.
// Multiplayer: `gh` runs as the person (their own login in their home), never as the service.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { cleanEnv } from './env.ts';
import type { Person } from './people.ts';
import { runAs } from './runas.ts';

/** The public repository the prompt asks for a star on. */
export const STAR_REPO = 'dreamshiftdev/dreamshift';

/** `owner/name` only: nothing that could walk to another API path. */
export const starPath = (repo: string): string | null => (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) && !repo.split('/').some((p) => p === '.' || p === '..') ? `user/starred/${repo}` : null);

/** Runs `gh api …`; true when it exits 0 (GitHub answered 204). Any failure (no gh, no login, no permission): false. */
function gh(person: Person | undefined, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (!settled) {
        settled = true;
        resolve(ok);
      }
    };
    if (person) {
      let child: ReturnType<typeof runAs>;
      try {
        // bash -l: the person's PATH, so their own gh and its login.
        child = runAs(person, 'pty', ['-c', 'exec env -u GH_TOKEN -u GITHUB_TOKEN gh api --hostname github.com "$@" >/dev/null 2>&1', 'taskdesk-star', ...args], { cwd: path.join(process.env.TASKDESK_PEOPLE_HOME ?? '/home', person.linuxUser), unit: `td-star-${randomUUID().replace(/-/g, '').slice(0, 12)}` });
      } catch {
        return done(false);
      }
      child.stdout?.resume();
      child.stderr?.resume();
      const timer = setTimeout(() => { child.kill(); done(false); }, 15_000);
      child.once('error', () => { clearTimeout(timer); done(false); });
      child.once('exit', (code) => { clearTimeout(timer); done(code === 0); });
      return;
    }
    // An environment token can belong to a task or the service. Use the person's stored GitHub sign-in.
    const env = cleanEnv();
    delete env.GH_TOKEN;
    delete env.GITHUB_TOKEN;
    execFile('gh', ['api', '--hostname', 'github.com', ...args], { env, timeout: 15_000 }, (err) => done(!err));
  });
}

/** Whether the GitHub login of this machine (of the person, in multiplayer) starred the repository. */
export function isStarred(person: Person | undefined, repo = STAR_REPO): Promise<boolean> {
  const p = starPath(repo);
  return p ? gh(person, [p]) : Promise.resolve(false);
}

/** Stars the repository with that login; false when it could not (then the web opens GitHub instead). */
export function starRepo(person: Person | undefined, repo = STAR_REPO): Promise<boolean> {
  const p = starPath(repo);
  return p ? gh(person, ['-X', 'PUT', p]) : Promise.resolve(false);
}
