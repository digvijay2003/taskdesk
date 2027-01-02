// How a shell command line is read, once for everything that looks at what an agent runs: the kit's hooks, the heavy-job
// rule (heavymatch.mjs) and the server (cardwatch.ts, closing.ts). It splits the line into its commands and says for
// each one which words it has and which folder it runs in, after the `cd`s before it. It reads, it never runs or
// expands anything: a folder that only the shell knows (`cd "$DIR"`, `cd -`) is null. Plain Node, no dependencies.
import os from 'node:os'
import path from 'node:path'

const KEYWORD = /^(?:if|elif|then|else|while|until|do|time|!|\{)$/
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/
// Programs that run the command after them, with their one-letter options that take a value as the next word.
const RUNNERS = { sudo: 'ugCDhpRrT', env: 'uC', command: '', exec: 'a', nohup: '', timeout: 'ks', xargs: 'nIPLsdEa' }
const SHELL = /^(?:ba|z|da|k)?sh$/
const base = w => w.replace(/^.*\//, '')

/** The command itself: its words without what stands before it (if, sudo -u x, env, VAR=value, timeout 5) and without
 *  the path of its program (`sudo /usr/bin/gh pr merge` → gh, pr, merge). */
function argvOf(words) {
  let i = 0
  while (i < words.length) {
    const w = base(words[i])
    if (KEYWORD.test(words[i]) || ASSIGNMENT.test(words[i])) i++
    else if (Object.hasOwn(RUNNERS, w)) {
      for (i++; /^-./.test(words[i] ?? ''); i++) if (/^-\w+$/.test(words[i]) && RUNNERS[w].includes(words[i].at(-1))) i++
      if (w === 'timeout') i++
    } else return [w, ...words.slice(i + 1)]
  }
  return []
}

/** The folder a path word names from `dir`; null when only the shell knows it (a variable, `~` without `home`). */
export function folder(dir, to, { home = os.homedir(), path: p = path } = {}) {
  if (/[$`]/.test(to)) return null
  if (to.startsWith('~')) return home && /^~(?:\/|$)/.test(to) ? p.join(home, to.slice(1)) : null
  return p.isAbsolute(to) ? p.resolve(to) : dir && p.resolve(dir, to)
}

// git's own options that take their value as the next word.
const GIT_VALUE_OPTS = new Set(['-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env'])

/** A git command without git's own options: { sub, args, dir }, dir after its `-C`s; null for any other command. */
export function gitCall({ argv, dir }, opts) {
  if (argv[0] !== 'git') return null
  let i = 1
  for (; argv[i]?.startsWith('-'); i++) {
    if (argv[i] === '-C') dir = folder(dir, argv[++i] ?? '.', opts)
    else if (argv[i].startsWith('-C')) dir = folder(dir, argv[i].slice(2), opts)
    else if (GIT_VALUE_OPTS.has(argv[i])) i++
  }
  return { sub: argv[i] ?? '', args: argv.slice(i + 1), dir }
}

/**
 * The commands of a shell command line, in order: [{ words, argv, plain, dir, from, inside }].
 * - words: all its words, quotes and escapes resolved, without redirections and comments; a `$(…)` stays as written.
 * - argv: the command itself (argvOf).
 * - plain: the words as one text, with a space for everything quoted or substituted.
 * - dir: the folder it runs in; null when unknown. A subshell's `cd` ends with its `)`.
 * - from: the command whose output is piped into it, or null.
 * - inside: '' for the line's own commands, '$(' in a substitution, 'sh' in the text a shell gets (`bash -c '…'`, or
 *   its heredoc). Any other heredoc is text, not commands.
 */
export function commands(line, opts = {}) {
  const out = []
  const read = (s, dir, inside, onlyText = false) => {
    let i = 0
    let heredocs = []

    // `…`: its text, commands on its own.
    const backtick = () => {
      const start = i++
      while (i < s.length && s[i] !== '`') i += s[i] === '\\' ? 2 : 1
      read(s.slice(start + 1, i++).replace(/\\([\\`$])/g, '$1'), here.at(-1), '$(')
      return s.slice(start, i)
    }
    // $(…), <(…), ${…} and $((…)) as written, from s[i]; commands inside $(…) and <(…) are read on the way.
    const substitution = () => {
      const start = i
      if (s.startsWith('((', i + 1) || s[i + 1] === '{') {
        const [open, close] = s[i + 1] === '{' ? '{}' : '()'
        let depth = 0
        for (i++; i < s.length; i++) {
          if (s[i] === '\\') i++
          else if (s[i] === open) depth++
          else if (s[i] === close && --depth === 0) break
        }
        i++
      } else {
        i += 2
        list(here.at(-1), '$(', true)
      }
      return s.slice(start, i)
    }
    const doubleQuoted = () => {
      let text = ''
      while (i < s.length && (onlyText || s[i] !== '"')) {
        if (s[i] === '\\' && '"\\$`\n'.includes(s[i + 1] ?? ' ')) {
          text += s[i + 1] === '\n' ? '' : s[i + 1]
          i += 2
        } else if (s[i] === '`') text += backtick()
        else if (s[i] === '$' && '({'.includes(s[i + 1] ?? ' ')) text += substitution()
        else text += s[i++]
      }
      i++
      return text
    }

    const here = []
    /** One list of commands, up to the `)` that closes it (`closed`) or the end of the text. */
    function list(dir, inside, closed) {
      here.push(dir)
      let words = []
      let plain = []
      let word = null
      let bare = ''
      let redirect = null // 'to' or a heredoc: the next word belongs to it
      let from = null
      const endWord = () => {
        if (word === null) return
        if (redirect?.body !== undefined) heredocs.push({ ...redirect, end: word })
        else if (!redirect) {
          words.push(word)
          plain.push(bare)
        }
        redirect = null
        word = null
        bare = ''
      }
      const endCommand = piped => {
        endWord()
        redirect = null
        const argv = argvOf(words)
        const cmd = words.length ? { words, argv, plain: plain.join(' '), dir: here.at(-1), from, inside } : null
        if (cmd) out.push(cmd)
        from = piped ? (cmd ?? from) : null
        words = []
        plain = []
        if (!cmd) return
        if (argv[0] === 'cd') {
          const to = argv.slice(1).find(w => !/^-./.test(w)) ?? '~'
          here[here.length - 1] = to === '-' ? null : folder(cmd.dir, to, opts)
        }
        const sh = cmd.words.findIndex(w => SHELL.test(base(w)))
        for (let k = sh + 1; sh >= 0 && cmd.words[k]?.startsWith('-'); k++) {
          if (/^-\w*c$/.test(cmd.words[k])) read(cmd.words[k + 1] ?? '', cmd.dir, 'sh')
        }
      }
      while (i < s.length) {
        const c = s[i]
        if (c === "'" || (c === '$' && s[i + 1] === "'")) {
          const ansi = c === '$'
          const start = (i += ansi ? 2 : 1)
          while (i < s.length && s[i] !== "'") i += ansi && s[i] === '\\' ? 2 : 1
          word = (word ?? '') + s.slice(start, i++)
          bare += ' '
          if (redirect) redirect.quoted = true
        } else if (c === '"') {
          i++
          word = (word ?? '') + doubleQuoted()
          bare += ' '
          if (redirect) redirect.quoted = true
        } else if (c === '`') {
          word = (word ?? '') + backtick()
          bare += ' '
        } else if ((c === '$' && '({'.includes(s[i + 1] ?? ' ')) || ('<>'.includes(c) && s[i + 1] === '(')) {
          word = (word ?? '') + substitution()
          bare += ' '
        } else if (c === '\\') {
          if (s[i + 1] !== '\n') {
            word = (word ?? '') + (s[i + 1] ?? '')
            bare += s[i + 1] ?? ''
            if (redirect) redirect.quoted = true
          }
          i += 2
        } else if (c === '#' && word === null) {
          while (i < s.length && s[i] !== '\n') i++
        } else if ('<>'.includes(c) || (c === '&' && s[i + 1] === '>')) {
          if (/^\d+$/.test(word ?? '')) {
            word = null // the 2 of 2>file
            bare = ''
          }
          endWord()
          const op = /^(?:&>>?|<<<|<<-?|<>|<&|<|>>|>&|>\||>)/.exec(s.slice(i, i + 3))[0]
          i += op.length
          redirect = /^<<-?$/.test(op) ? { body: '', tabs: op === '<<-', at: out.length } : { to: op }
        } else if (c === '\n') {
          endCommand(false)
          i++
          const due = heredocs
          heredocs = []
          for (const h of due) heredoc(h, inside)
        } else if (/\s/.test(c)) {
          endWord()
          i++
        } else if (c === '(') {
          if (s[i + 1] === '(' && word === null && !words.length) {
            i-- // ((…)) is arithmetic, read like $((…))
            substitution()
            continue
          }
          endCommand(false)
          i++
          list(here.at(-1), inside, true)
        } else if (c === ')') {
          endCommand(false)
          i++
          if (closed) break
        } else if (';&|'.includes(c)) {
          const op = /^(?:&&|\|\||\|&|[;&|])/.exec(s.slice(i, i + 2))[0]
          endCommand(op === '|' || op === '|&')
          i += op.length
        } else {
          word = (word ?? '') + c
          bare += c
          i++
        }
      }
      endCommand(false)
      here.pop()
    }
    /** The lines of a heredoc, from s[i]: commands when a shell on its line reads them, else text. */
    function heredoc(h, inside) {
      const body = []
      while (i < s.length) {
        const stop = s.indexOf('\n', i)
        const l = s.slice(i, stop < 0 ? s.length : stop)
        i = stop < 0 ? s.length : stop + 1
        if ((h.tabs ? l.replace(/^\t+/, '') : l) === h.end) break
        body.push(l)
      }
      const dir = here.at(-1)
      if (out.slice(h.at).some(c => c.argv.some(w => SHELL.test(base(w)) || w === 'ssh'))) read(body.join('\n'), dir, 'sh')
      else if (!h.quoted) read(body.join('\n'), dir, inside, true)
    }

    if (onlyText) {
      here.push(dir)
      doubleQuoted()
    } else list(dir, inside, false)
  }
  read(String(line ?? ''), opts.cwd ?? null, '')
  return out
}
