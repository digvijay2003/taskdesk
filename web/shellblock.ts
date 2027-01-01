/** Shell command blocks in chat messages (like Claude's): a ```bash (sh, shell, zsh, console) block gets a Run button
 *  next to Copy that runs it in the app's terminal, and light colors (the program, flags, strings, comments). Pure;
 *  tested in shellblock.test.ts. */

export const SHELL_LANGS = new Set(["bash", "sh", "shell", "zsh", "console", "terminal"]);

/** The language of a `<code>` element's class ("language-bash" → "bash"). */
export const langOf = (cls: string | null | undefined) => /(?:^|\s)language-([\w-]+)/.exec(cls ?? "")?.[1]?.toLowerCase() ?? "";

const PROMPT = /^\s*\$ /;
/** The shell's `> ` prompt on a line that goes on the command above (an empty line may have lost its space). Only at
 *  the line's start: an indented `> file` is a redirect. */
const MORE_PROMPT = /^>(?: |$)/;
/** A command's lines without the shell's `> ` prompt after the first; the lines inside a heredoc or quoted string keep it
 *  unless each of them has it (it is then their own text, like a Markdown quote). */
function unprompted(cmd: string[], inside: boolean[]) {
  const all = cmd.every((l, i) => !inside[i] || MORE_PROMPT.test(l));
  return cmd.map((l, i) => (i && (all || !inside[i]) ? l.replace(MORE_PROMPT, "") : l));
}

/** The quote a line's tokens leave open at its end (`"`, `'` or `$'`), or "": its last token is a string without its end. */
function openQuote(toks: ShellTok[]): string {
  const last = toks.at(-1);
  if (last?.k !== "str") return "";
  const q = last.t[0] === "'" && toks.at(-2)?.t.endsWith("$") ? "$'" : last.t[0];
  const closed = q === '"' ? /^"(?:[^"\\]|\\[\s\S])*"$/ : q === "'" ? /^'[^']*'$/ : /^'(?:[^'\\]|\\[\s\S])*'$/;
  return closed.test(last.t) ? "" : q;
}
const HEREDOC_WORD = /^\\?([A-Za-z_][\w.-]*)$/;
const HEREDOC_QUOTED = /^(?:'([A-Za-z_][\w.-]*)'|"([A-Za-z_][\w.-]*)")$/;

/** The end words of the heredocs a line's tokens start (`cat <<'EOF'`, `<<-END`, `<<\EOF`); not `<<` inside quotes or
 *  comments, `<<<` here-strings, or arithmetic shifts like `$((1<<2))` or `$(( a << b ))`. */
function heredocEnds(toks: ShellTok[]): string[] {
  const ends: string[] = [];
  let arith = 0; // open `((`: a `<<` inside `$(( a << b ))` or `(( a << b ))` is a shift
  for (let i = 0; i + 1 < toks.length; i++) {
    const pair = toks[i].k === "op" && toks[i + 1].k === "op" ? toks[i].t + toks[i + 1].t : "";
    if (pair === "((" || (pair === "))" && arith > 0)) (arith += pair === "((" ? 1 : -1), i++;
    if (arith > 0 || pair !== "<<" || toks[i - 1]?.t === "<") continue;
    let j = i + 2;
    if (toks[j]?.t === "<") continue;
    if (toks[j]?.t === "-") j++;
    while (/^\s+$/.test(toks[j]?.t ?? "")) j++;
    const tok = toks[j];
    if (!tok || tok.k === "com" || tok.k === "op" || tok.k === "var") continue;
    const m = tok.k === "str" ? HEREDOC_QUOTED.exec(tok.t) : HEREDOC_WORD.exec(j === i + 2 ? tok.t.replace(/^-/, "") : tok.t);
    if (m) ends.push(m[1] ?? m[2]);
  }
  return ends;
}

/** Each compound command's opening word and closing word: keywords and braces as a command's first word (and the `{`
 *  of a function: `f() {`, `function f {`), parentheses anywhere. */
const CLOSES = new Map([["for", "done"], ["while", "done"], ["until", "done"], ["select", "done"], ["if", "fi"], ["case", "esac"], ["{", "}"], ["(", ")"]]);

/** Reads a command line by line and says after each line whether it goes on in the next one: "" when it is complete,
 *  "body" inside a heredoc (lines are taken as they are, up to its end word), "quote" inside an open quote (`"`, `'`,
 *  `$'`), "more" after an unescaped `\` or a `&&`, `||` or `|` at the end, "line" inside a compound command (`CLOSES`).
 *  Keywords count only as a command's first word, never in strings or comments; a `)` that closes no `(` is a case
 *  pattern's: it closes nothing, and a command starts after it. */
function goesOn() {
  let quote = ""; // the quote the line before left open: the next line's tokens start inside it
  let body: string[] = []; // end words of the heredocs being read
  let pending: string[] = []; // heredocs started on a line that goes on: their body starts after it
  let more = false; // the last line ends in `\`, `&&`, `||` or `|`
  const open: string[] = []; // the closing word of each open compound command, innermost last
  return (line: string): "" | "body" | "quote" | "more" | "line" => {
    if (body.length) line.trim() === body[0] && body.shift();
    else {
      const toks = shellTokens(quote + line);
      quote = openQuote(toks);
      let start = false; // after a case pattern's `)`
      const words = toks.filter((x) => x.t.trim());
      for (const [i, { t, k }] of words.entries()) {
        const fnOpen = t === "{" && (words[i - 1]?.t === ")" || words[i - 2]?.t === "function"); // a function's `{`
        const key: string = k === "cmd" || start || fnOpen || /^[()]$/.test(t) ? t : "";
        start = key === ")" && open.at(-1) !== ")";
        if (key && key === open.at(-1)) open.pop();
        else if (CLOSES.has(key)) open.push(CLOSES.get(key)!);
      }
      const code = toks.filter((x) => x.k !== "com");
      const backslash = (/\\+$/.exec(code.map((x) => x.t).join(""))?.[0].length ?? 0) % 2 === 1;
      more = backslash || /^(?:&&|\|\|?)$/.test(code.filter((x) => x.t.trim()).at(-1)?.t ?? "");
      pending.push(...heredocEnds(toks));
      if (!quote && !backslash) [body, pending] = [pending, []];
    }
    return body.length ? "body" : quote ? "quote" : more ? "more" : open.length ? "line" : "";
  };
}

/** The command to run from a block's text: `$ ` prompts dropped; when some lines have a prompt, only those count (the
 *  rest is output), each with the lines it goes on in (`goesOn`), without the shell's `> ` prompt on them. A command
 *  still open at the next prompt or the block's end takes no output along: only its `> ` lines after a line that ends
 *  in `\`, `&&`, `||` or `|`. Empty when nothing is left. */
export function commandOf(text: string, lang: string): string {
  const lines = text.replace(/\n$/, "").split("\n");
  void lang;
  if (!lines.some((l) => PROMPT.test(l))) return lines.join("\n").trim();
  const kept: string[] = [];
  let cmd: string[] = []; // the command being read: its line without the prompt and the lines after it
  let inside: boolean[] = []; // which of them are inside a heredoc or quoted string
  let sure = 0; // its first lines that belong to it also when it is still open: the first and its `> ` lines after "more"
  let [read, open] = [goesOn(), "" as ReturnType<ReturnType<typeof goesOn>>];
  for (const l of [...lines, null]) {
    if (l !== null && (open === "body" || (open && !PROMPT.test(l)))) {
      if (sure === cmd.length && open === "more" && MORE_PROMPT.test(l)) sure++;
      cmd.push(l);
      inside.push(open === "body" || open === "quote");
      open = read(l.replace(MORE_PROMPT, ""));
      continue;
    }
    if (cmd.length) kept.push(unprompted(open ? cmd.slice(0, sure) : cmd, inside).join("\n"));
    cmd = l !== null && PROMPT.test(l) ? [l.replace(PROMPT, "")] : [];
    [read, inside, sure] = [goesOn(), [false], 1];
    open = cmd.length ? read(cmd[0]) : "";
  }
  return kept.join("\n").trim();
}

export type ShellTok = { t: string; k?: "cmd" | "sudo" | "flag" | "str" | "var" | "com" | "op" };

/** Splits one line into colored parts: the first word of each command (after sudo/env, and after a keyword that a
 *  command follows, like `if` or `do`), flags, quoted strings, $VARS, comments and the operators | && ; > ( ). */
export function shellTokens(line: string): ShellTok[] {
  const out: ShellTok[] = [];
  // A `#` starts a comment only at the start of a word (line start, after whitespace or an operator), not after a
  // variable (`$DIR#frag`) or a closing quote (`"a"#b`), where the shell keeps it as part of the word.
  // Single quotes take everything up to the next quote as it is, a backslash too (`tr '\' '/'`); only `$'…'` and double
  // quotes have escapes. Outside quotes a backslash keeps the next character in the word (`it\'s` opens no string).
  const re = /(\s+)|((?<![^\s|;&<>])#.*$)|((?<=\$)'(?:[^'\\]|\\[\s\S]?)*'?|'[^']*'?|"(?:[^"\\]|\\[\s\S]?)*"?)|(\|\||&&|[|;&()]|>>?|<)|(\$\{?\w+\}?)|((?:[^\s|;&<>()'"\\]|\\.?)+)/g;
  let start = true;
  let assign = false; // inside `NAME=value`: the command comes after it, also when the value is quoted
  // What comes back after each open `(`: inside a word (`$(…)`, `$((…))`, `=(…)`) the word goes on after its `)`, so
  // `V=$(git describe) make` still colors make; after a subshell's `)` no command follows.
  const parens: { start: boolean; assign: boolean }[] = [];
  for (let m = re.exec(line); m; m = re.exec(line)) {
    const [s, ws, com, str, op, v, word] = m;
    const wasAssign = assign;
    if (ws || op) assign = false;
    if (ws) out.push({ t: s });
    else if (com) out.push({ t: s, k: "com" });
    else if (str) (out.push({ t: s, k: "str" }), (start &&= assign));
    else if (op === "(") {
      const inWord = /[$=(]$/.test(out.at(-1)?.t ?? "");
      parens.push(inWord ? { start, assign: wasAssign } : { start: false, assign: false });
      out.push({ t: s, k: "op" });
      start = !/[=(]$/.test(out.at(-2)?.t ?? "");
    } else if (op === ")") {
      const back = parens.pop() ?? { start: false, assign: false };
      out.push({ t: s, k: "op" });
      (start = back.start), (assign = back.assign);
    } else if (op) (out.push({ t: s, k: "op" }), (start = /^(?:\|\|?|&&?|;)$/.test(s)));
    else if (v) (out.push({ t: s, k: "var" }), (start &&= assign));
    else if (word) {
      if (start && (assign || /^\w+=/.test(word))) (out.push({ t: s, k: "var" }), (assign = true));
      else if (start && /^(sudo|env|time|exec|nohup)$/.test(word)) out.push({ t: s, k: "sudo" });
      else if (start) (out.push({ t: s, k: "cmd" }), (start = /^(?:if|then|else|elif|while|until|do|!|\{)$/.test(word)));
      else out.push({ t: s, k: /^--?[\w-]/.test(word) ? "flag" : undefined });
    }
  }
  return out;
}
