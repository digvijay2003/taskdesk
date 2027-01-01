#!/usr/bin/env node
// The limit of open pull requests per outside person (CONTRIBUTING.md, "What we merge from outside").
// A person outside the team may have LIMIT pull requests open at once. Their oldest ones stay open; every newer one
// is closed with a short comment, and they can open it again once one of the others is merged or closed. A PR that is
// already approved or in the merge queue is never closed: it is kept first, before the oldest.
// Team and bots never count: the repository's owners, members and collaborators, bot accounts, and EXEMPT.
//
// The merge-queue bot (merge-queue.mjs next to this file, its `run` loop) closes what is over the limit every
// EVERY_MS: GitHub drops most short-interval scheduled runs, so a schedule left PRs open for hours.
// .github/workflows/pr-limit.yml runs the same by hand (Actions › PR limit › Run workflow) while the bot is off.
//
//   pr-limit.mjs               every open PR: list what is over the limit (dry run)
//   pr-limit.mjs --close       every open PR: close what is over the limit
//   pr-limit.mjs --pr <n>      only PR n: close it if it is over the limit
//
// No packages: Node 22 and the gh CLI (GH_TOKEN or its login: pull requests write). Tests: scripts/pr-limit.test.mjs.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const LIMIT = 2;
/** How often the merge-queue bot closes what is over the limit. */
export const EVERY_MS = 10 * 60e3;
const REPO = process.env.PR_LIMIT_REPO || process.env.GITHUB_REPOSITORY || 'dreamshiftdev/dreamshift';
// Team accounts that contribute from a fork without being collaborators.
export const EXEMPT = ['jholterh'];
const TEAM = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

export const COMMENT =
  `Thanks for this! You already have ${LIMIT} open pull requests here, which is our limit per person, so we closed this ` +
  `one for now. Once one of your others is merged or closed, open it again (or a new one) and we will look at it. ` +
  `The limit keeps reviews fair for everyone: CONTRIBUTING.md, "What we merge from outside".`;

/** Whether a PR counts for the limit: from a fork, by a person outside the team. */
export const counts = (pr, exempt = EXEMPT) =>
  !!pr.isCrossRepository && !!pr.author && !pr.author.bot && !TEAM.has(pr.authorAssociation) &&
  !exempt.includes(pr.author.login) && !/\[bot\]$/.test(pr.author.login);

/** Approved or in the merge queue: kept before every other PR of the person. */
export const settled = (pr) => pr.reviewDecision === 'APPROVED' || (pr.labels || []).some((l) => /^queue(:|$)/.test(l));

/** The open PRs over the limit: per person, all but `limit` of them, kept in this order: approved or queued ones, then
 *  the oldest. prs: { number, createdAt, author: { login, bot }, authorAssociation, isCrossRepository, reviewDecision,
 *  labels: [name] }. Returns [{ number, login, open }] by number. */
export function overLimit(prs, { limit = LIMIT, exempt = EXEMPT } = {}) {
  const byAuthor = new Map();
  for (const pr of prs) {
    if (!counts(pr, exempt)) continue;
    const list = byAuthor.get(pr.author.login) || [];
    list.push(pr);
    byAuthor.set(pr.author.login, list);
  }
  const out = [];
  for (const [login, list] of byAuthor) {
    list.sort((a, b) => settled(b) - settled(a) || Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.number - b.number);
    for (const pr of list.slice(limit)) if (!settled(pr)) out.push({ number: pr.number, login, open: list.length });
  }
  return out.sort((a, b) => a.number - b.number);
}

/** Whether the bot's loop runs the limit now: never ran, EVERY_MS since the last run, or the clock went back. */
export const limitDue = (last, now, every = EVERY_MS) => !last || now - last >= every || now < last;

const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input, maxBuffer: 64 << 20 });

function openPrs(repo) {
  const [owner, name] = repo.split('/');
  const query = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){
    pullRequests(states:OPEN,first:100,after:$after){pageInfo{hasNextPage endCursor}
    nodes{number createdAt isCrossRepository authorAssociation reviewDecision labels(first:20){nodes{name}}
    author{login __typename}}}}}`;
  const prs = [];
  let after = null;
  do {
    const args = ['api', 'graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`];
    if (after) args.push('-f', `after=${after}`);
    const page = JSON.parse(gh(args)).data.repository.pullRequests;
    for (const n of page.nodes) {
      prs.push({ ...n, labels: n.labels.nodes.map((l) => l.name), author: n.author && { login: n.author.login, bot: n.author.__typename === 'Bot' } });
    }
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  return prs;
}

function close({ number }, repo) {
  gh(['pr', 'close', String(number), '--repo', repo, '--comment', COMMENT]);
}

/** Every open PR of `repo`: closes (or with close false only lists) the ones over the limit. Returns them. */
export function closeOverLimit({ repo = REPO, close: doClose = true } = {}) {
  const over = overLimit(openPrs(repo));
  if (doClose) for (const o of over) close(o, repo);
  return over;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf('--pr');
  if (at >= 0) {
    const n = Number(argv[at + 1]);
    if (!Number.isInteger(n) || n <= 0) throw new Error('--pr needs a pull request number');
    const hit = overLimit(openPrs(REPO)).find((o) => o.number === n);
    if (!hit) console.log(`#${n}: within the limit`);
    else { close(hit, REPO); console.log(`#${n} (${hit.login}, ${hit.open} open): closed, over the limit`); }
  } else {
    const doClose = argv.includes('--close');
    const over = closeOverLimit({ close: doClose });
    for (const o of over) console.log(`#${o.number}\t${o.login}\t${o.open} open\t${doClose ? 'closed' : 'over the limit'}`);
    console.log(`${over.length} pull request(s) over the limit${doClose ? ', closed' : ' (dry run; --close closes them)'}`);
  }
}
