/**
 * A file path in the chat's text (inline code): a click or tap opens that file in the local browser beside the chat
 * (POST /api/tasks/<id>/open-path, server/openpath.ts). One rule for the web, the server, the iPhone (`ChatPath` in
 * LocalBrowser.swift) and Android (`ChatPath` in LocalBrowser.kt): all run the cases in chatpath.cases.json.
 *
 * A path: relative to the chat's folder ("web/App.tsx", "./a.md"), from the home ("~/notes/plan.md") or absolute
 * ("/tmp/report.pdf", "file:///tmp/report.pdf"), with an optional line (":120", ":120-135", ":3:7", taken off). A folder
 * counts only with its full path and a slash at the end ("~/site/"). Not a path: a command, a URL, a word, an API
 * route ("/api/tasks/:id"), a shell word ("$HOME/x.ts"), `..` or `.` parts, a version ("1.5"), a domain ("example.com").
 */
export type ChatPath = { path: string; line?: number };

/** A path part that is a shell word or a call, not a name. Frameworks' route folders and files stay: "(marketing)" and
 *  "(.)photo" (Next.js, SvelteKit groups), "posts.$postId.tsx" (Remix, TanStack Router). */
export function unfitPart(part: string): boolean {
  const name = /^\([A-Za-z0-9_.-]+\)[A-Za-z0-9_.-]*$/.test(part) ? part.replace(/[()]/g, "") : part;
  return /[<>|"'`*?{}()$;,\\]/.test(name.replace(/\$(?=[A-Za-z_])/g, ""));
}

const DOMAIN = /\.(com|org|net|edu|gov|de|io|dev|ai|co|me|eu|id|us|uk|fr|ch|at|nl)$/i;

export function chatPathOf(text: string): ChatPath | null {
  let s = text.trim();
  if (!s || s.length > 500 || /\s/.test(s)) return null;
  if (/^file:\/\//i.test(s)) {
    s = s.slice("file://".length).replace(/^localhost(?=\/)/i, "");
    try {
      s = decodeURIComponent(s);
    } catch {
      return null;
    }
  } else if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(s)) return null;
  const m = /^(.*?)(?::(\d+)(?:-\d+)?)?(?::\d+)?$/.exec(s);
  if (!m) return null;
  let p = m[1];
  const line = m[2] ? Number(m[2]) : undefined;
  if (p.startsWith("./")) p = p.slice(2);
  if (!p || p.includes(":") || p.startsWith("//") || p.startsWith("$") || (p.startsWith("~") && !p.startsWith("~/"))) return null;
  const home = p.startsWith("~/");
  const abs = p.startsWith("/");
  const body = home ? p.slice(2) : abs ? p.slice(1) : p;
  const folder = body.endsWith("/");
  const parts = (folder ? body.slice(0, -1) : body).split("/");
  if (parts.some((x) => !x || x === "." || x === "..") || parts.some(unfitPart)) return null;
  // A folder: only with its full path ("~/site/", "/tmp/out/"), never "src/" alone (a word with a slash).
  if (folder) return (abs || home) && !line ? { path: p } : null;
  const last = parts[parts.length - 1];
  // A file name with an extension ("App.tsx", "README.md"), or a known name without one; a bare word stays code.
  const named = /^[^.].*\.[A-Za-z0-9]{1,10}$/.test(last) || /^\.[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(last) || /^(Makefile|Dockerfile|LICENSE|README|Procfile|Gemfile)$/.test(last);
  if (!named) return null;
  if (parts.length === 1 && !abs && !home) {
    // "1.5" or "v2.0" alone is a number, not a file.
    if (/^v?\d+(\.\d+)+$/.test(last)) return null;
    // One name alone, without a line: "App.tsx" or "demo.mp4", not "i.e", "task.id" or "example.com".
    if (!line && (!/^[^.]{2,}.*\.[a-z][a-z0-9]{0,4}$/i.test(last) || DOMAIN.test(last))) return null;
  }
  return line ? { path: p, line } : { path: p };
}
