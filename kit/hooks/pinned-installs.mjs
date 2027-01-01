#!/usr/bin/env node
// taskdesk pinned-installs: a PreToolUse hook for Bash against supply-chain attacks through installs an agent
// makes on the spot. Agents run with wide rights (on a server: the person's keys, sudo), so a hijacked package
// release that an agent pulls in runs with all of them. Most hijacked releases are found and pulled within hours to
// days; so a package from outside a lockfile must name an exact version, and that version must be out for
// MIN_DAYS (3) days.
//
// Checked, as commands (not as text inside grep or echo):
//   npx -y|--yes PKG, npx PKG@latest, npx PKG not installed → PKG@x.y.z (a tool already in node_modules runs as before;
//   without a terminal npx assumes --yes)
//   npx -p|--package PKG …                      → each PKG@x.y.z
//   npm i -g / npm install --global / pnpm add -g / yarn global add / bun add -g   → name@x.y.z
//   npm i PKG / yarn add PKG / bun add PKG (adds to a project without a release-age guard) → name@x.y.z
//   uvx PKG, uv tool install PKG, pipx install|run PKG, pip install PKG / uv pip install PKG → PKG@x.y.z or PKG==x.y.z
//   (uvx/uv tool: --from PKG and every --with PKG too)
//   curl|wget … | sh|bash|zsh|python                                                   → download, read, then run
// Not checked: installs from a lockfile (pnpm/npm ci, `pnpm install`, `pip install -r`), `pnpm add` (pnpm's own
// minimumReleaseAge guards it), local paths and git URLs, apt (the distribution's signed archive).
//
// A pinned version younger than MIN_DAYS is refused too (asked at the npm registry or PyPI, 5 s at most; when they
// cannot be reached the call runs). A hit exits 2 with what to do instead. Profile "team" turns it on.
//
// Emergency: a security fix does not wait. A command that names the vulnerability it fixes
// (SECURITY_FIX=CVE-2026-1234 npm i -g pkg@1.2.4, or a GHSA id) may install a pinned version younger than MIN_DAYS;
// the exact version is still required, and the id stays in the session's history.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { commands } from '../lib/shellwords.mjs'

export const MIN_DAYS = Number(process.env.TASKDESK_KIT_MIN_RELEASE_DAYS ?? 3)

const PKG_OPTS_WITH_VALUE = new Set(['--registry', '--prefix', '-C', '--dir', '--cache', '--python', '-p', '--from', '--with', '--index-url', '-i', '--extra-index-url', '--package'])
/** The package words (not options, not values of options) of an install command. */
function packages(words) {
  const out = []
  for (let i = 0; i < words.length; i++) {
    if (PKG_OPTS_WITH_VALUE.has(words[i])) i++
    else if (!words[i].startsWith('-')) out.push(words[i])
  }
  return out
}
const local = p => /^(\.{0,2}\/|~|file:|git\+|https?:|github:|link:|workspace:)/.test(p) || /\.(tgz|tar\.gz|whl|zip)$/.test(p)
const npmName = p => p.replace(/@[^@/]+$/, '')
const npmVersion = p => (/^(@[^/]+\/)?[^@]+@(.+)$/.exec(p) ?? [])[2] ?? null
const exact = v => !!v && /^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(v)
const pySplit = p => {
  const m = /^([A-Za-z0-9._-]+)(?:\[[^\]]*\])?(?:==|@)(\d[\w.+!-]*)$/.exec(p)
  return m ? { name: m[1], version: m[2] } : { name: p.replace(/[<>=!~@\[].*$/, ''), version: null }
}

/** The folder npm treats as the project for `dir` (npm's local prefix): the nearest one with a package.json or a
 * node_modules folder, else `dir` itself. */
function npmPrefix(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'package.json')) || fs.existsSync(path.join(d, 'node_modules'))) return d
    if (path.dirname(d) === d) return dir
  }
}
/** Whether npx runs `name` from what is installed instead of fetching it: a bin or a package of that name in the
 * project's node_modules or in npm's global folder (next to node, or the configured prefix). */
export function npxInstalled(name, cwd = process.cwd(), env = process.env) {
  const prefixes = [path.dirname(path.dirname(process.execPath)), env.npm_config_prefix, env.NPM_CONFIG_PREFIX].filter(Boolean)
  const places = [path.join(npmPrefix(path.resolve(cwd)), 'node_modules')]
  for (const p of prefixes) places.push(path.join(p, 'lib', 'node_modules'), path.join(p, 'node_modules'))
  return places.some(nm => fs.existsSync(path.join(nm, '.bin', name)) || fs.existsSync(path.join(nm, name, 'package.json'))) ||
    prefixes.some(p => !name.includes('/') && fs.existsSync(path.join(p, 'bin', name)))
}

/** The values of an option, as `--opt value` or `--opt=value` (names: its spellings), each split at commas if `commas`. */
function optionValues(words, names, commas = false) {
  const out = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    let v = null
    if (names.includes(w)) v = words[++i]
    else {
      const n = names.find(n => n.startsWith('--') && w.startsWith(`${n}=`))
      if (n) v = w.slice(n.length + 1)
    }
    if (v == null) continue
    out.push(...(commas ? v.split(',') : [v]).map(x => x.trim()).filter(Boolean))
  }
  return out
}

/** What one tool call would install without a pin, plus the pinned ones whose age to check. */
export function check(call) {
  if (call?.tool_name !== 'Bash') return { loose: [], pinned: [] }
  const loose = []
  const pinned = []
  const npm = (label, list) => {
    for (const p of list) {
      if (local(p)) continue
      const v = npmVersion(p)
      if (exact(v)) pinned.push({ eco: 'npm', name: npmName(p), version: v })
      else loose.push(`${label} ${p}`)
    }
  }
  // npx: when it may download. -y/--yes or a version asked for always; a bare `npx PKG` too unless PKG is already
  // installed: without a terminal (an agent's Bash) npx assumes --yes and fetches the newest release.
  const npx = (words, dir) => {
    // -p/--package PKG: npx fetches each named package; the first word after them is then the command, not a package.
    // Only npx's own options: after the command name, -p belongs to the tool (tsc -p tsconfig.json), and so does --no.
    let cmdAt = 0
    while (words[cmdAt]?.startsWith('-')) cmdAt += PKG_OPTS_WITH_VALUE.has(words[cmdAt]) ? 2 : 1
    const own = words.slice(0, cmdAt)
    const named = optionValues(own, ['-p', '--package'])
    if (named.length) return npm('npx --package', named)
    const first = words[cmdAt]
    if (!first) return
    const yes = words.some(w => w === '-y' || w === '--yes')
    const no = own.some(w => w === '--no' || w === '--no-install') // refuses to fetch
    if (yes || npmVersion(first) || (!no && !npxInstalled(first, dir))) npm('npx', [first])
  }
  // Python: uvx, uv tool install, pipx install/run, pip install, uv pip install.
  const py = (label, words, firstOnly) => {
    if (words.some(w => ['-r', '--requirement', '-e', '--editable'].includes(w))) return
    // --from PKG names the package the command comes from; --with PKG (repeatable, comma lists) adds more.
    const from = optionValues(words, ['--from'])
    const list = [...(from.length ? from : firstOnly ? packages(words).slice(0, 1) : packages(words)), ...optionValues(words, ['--with'], true)]
    for (const p of list) {
      if (local(p) || p === '.') continue
      const s = pySplit(p)
      if (!s.version) loose.push(`${label} ${p}`)
      else pinned.push({ eco: 'pypi', name: s.name, version: s.version })
    }
  }
  const cwd = call?.cwd ?? process.cwd()
  for (const c of commands(call?.tool_input?.command, { cwd })) {
    const [tool, a, b] = c.argv
    const rest = c.argv.slice(2)
    if (tool === 'npx') npx(c.argv.slice(1), c.dir ?? cwd)
    else if (/^(?:npm|pnpm|bun)$/.test(tool) && /^(?:i|install|add)$/.test(a)) {
      if (rest.includes('-g') || rest.includes('--global')) npm(tool === 'npm' ? 'npm install -g' : `${tool} add -g`, packages(rest))
      // Into a project without pnpm's guard: npm/yarn/bun add with a package name.
      else if (tool === 'npm' || (tool === 'bun' && a === 'add')) npm(tool === 'npm' ? 'npm install' : 'bun add', packages(rest))
    } else if (tool === 'yarn' && a === 'global' && b === 'add') npm('yarn global add', packages(c.argv.slice(3)))
    else if (tool === 'yarn' && a === 'add') npm('yarn add', packages(rest))
    else if (tool === 'uvx') py('uvx', c.argv.slice(1), true)
    else if (tool === 'uv' && a === 'tool' && /^(?:install|run)$/.test(b)) py('uv tool install', c.argv.slice(3), true)
    else if (tool === 'pipx' && /^(?:install|run)$/.test(a)) py('pipx', rest, true)
    else if (/^pip3?$/.test(tool) && a === 'install') py('pip install', rest, false)
    else if (tool === 'uv' && /^pip3?$/.test(a) && b === 'install') py('pip install', c.argv.slice(3), false)
    else if (/^python3?$/.test(tool) && a === '-m' && b === 'pip' && c.argv[3] === 'install') py('python -m pip install', c.argv.slice(4), false)
    // Install scripts piped straight into a shell, or into a python that runs them (`python3 -c …` only reads them).
    const script = c.argv.slice(1).find(w => !/^-[^cm]/.test(w))
    if (/^(?:ba|z|da)?sh$/.test(tool) || (/^python3?$/.test(tool) && (!script || script === '-'))) {
      let source = c.from
      while (source && !/^(?:curl|wget)$/.test(source.argv[0])) source = source.from
      if (source) loose.push('curl … | sh')
    }
  }
  return { loose, pinned }
}

/** When this exact version came out (ms), or null when the registry cannot say. */
async function publishedAt({ eco, name, version }) {
  try {
    if (eco === 'npm') {
      const r = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2F')}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) })
      if (!r.ok) return null
      const t = (await r.json())?.time?.[version]
      return t ? Date.parse(t) : null
    }
    const r = await fetch(`https://pypi.org/pypi/${encodeURIComponent(name)}/${encodeURIComponent(version)}/json`, { signal: AbortSignal.timeout(5000) })
    if (!r.ok) return null
    const files = (await r.json())?.urls ?? []
    const times = files.map(f => Date.parse(f.upload_time_iso_8601 ?? f.upload_time)).filter(Number.isFinite)
    return times.length ? Math.min(...times) : null
  } catch {
    return null
  }
}

/** The pinned packages younger than MIN_DAYS. */
export async function tooYoung(pinned, now = Date.now(), lookup = publishedAt) {
  const young = []
  for (const p of pinned.slice(0, 10)) {
    const at = await lookup(p)
    if (at && now - at < MIN_DAYS * 86_400_000) young.push(`${p.name}@${p.version} (out for ${Math.max(0, Math.floor((now - at) / 3_600_000))} h)`)
  }
  return young
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  let call = {}
  try {
    call = JSON.parse(fs.readFileSync(0, 'utf8') || '{}')
  } catch {
    process.exit(0)
  }
  const { loose, pinned } = check(call)
  if (loose.length) {
    process.stderr.write(
      `Blocked by taskdesk (pinned-installs): ${loose.join(', ')}. Supply chain: a package from outside a lockfile ` +
        `needs an exact version that is out for at least ${MIN_DAYS} days. Look up the versions ` +
        '(npm view PKG time --json / https://pypi.org/pypi/PKG/json), take the newest one older than that, and run it ' +
        'pinned: npx -y PKG@1.2.3, npm i -g PKG@1.2.3, uvx PKG@1.2.3, pip install PKG==1.2.3. For an install script ' +
        '(curl … | sh): download it to a file, read it, then run the file. In a project, add packages with pnpm ' +
        '(its minimumReleaseAge guards them).\n',
    )
    process.exit(2)
  }
  const fix = /\bSECURITY_FIX=(CVE-\d{4}-\d{4,}|GHSA(?:-[a-z0-9]{4}){3})\b/i.test(String(call?.tool_input?.command ?? ''))
  if (pinned.length && !fix) {
    const young = await tooYoung(pinned)
    if (young.length) {
      process.stderr.write(
        `Blocked by taskdesk (pinned-installs): ${young.join(', ')} is younger than ${MIN_DAYS} days. Take the newest ` +
          `version that is out for at least ${MIN_DAYS} days (npm view PKG time --json / https://pypi.org/pypi/PKG/json). ` +
          'A security fix that cannot wait: name it in the command, SECURITY_FIX=CVE-YYYY-NNNN <the same command>.\n',
      )
      process.exit(2)
    }
  }
  process.exit(0)
}
