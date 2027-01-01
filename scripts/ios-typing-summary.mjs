// The iPhone typing harness's numbers (TypingPerfTests, ios/Dreamshift/TypingProbe.swift) from the simulator's unified log:
// one row per run of each case. node scripts/ios-typing-summary.mjs <unified.log> → Markdown for the run's summary.
// keys: keys the app could type in its 10 s window out of 200 (a busy main thread skips some); field: characters that
// reached the reply box; slow: frames over 25 ms; worst and p90: frame times in ms; hitch: the time beyond 16.7 ms
// per frame, summed; shown: the chat's rows when the box first got the focus (its trim).
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function parse(text) {
  const runs = [];
  let shown = null;
  let inWindow = false;
  let overlap = false;
  for (const line of text.split('\n')) {
    const trim = line.match(/NOTE trim .*shown=(\d+)/);
    if (trim) { shown ??= Number(trim[1]); continue; }
    if (line.includes('MARK START ')) { inWindow = true; overlap = false; continue; }
    if (line.includes('READY ') && inWindow) { overlap = true; continue; }
    if (line.includes('MARK END ')) { inWindow = false; continue; }
    const m = line.match(/RESULT (\S+) (.*)$/);
    if (!m) continue;
    const r = { name: m[1], shown, overlap };
    for (const [, k, v, of] of m[2].matchAll(/(\w+)=(-?\d+)(?:\/(\d+))?/g)) {
      r[k] = Number(v);
      if (of) r[`${k}Of`] = Number(of);
    }
    runs.push(r);
    shown = null;
    overlap = false;
  }
  return runs;
}

export function table(runs) {
  if (!runs.length) return 'No typing results in the log (RESULT lines from TypingProbe).\n';
  const cases = [...new Set(runs.map((r) => r.name))];
  const out = ['| case | run | keys | field | slow frames | worst ms | p90 ms | hitch ms | frames | shown |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const c of cases) {
    runs.filter((r) => r.name === c).forEach((r, i) => {
      const flag = r.overlap ? ' (READY in window)' : '';
      out.push(`| ${c}${flag} | ${i + 1} | ${r.keys}/${r.keysOf} | ${r.field} | ${r.slow} | ${r.worst} | ${r.p90} | ${r.hitch} | ${r.frames} | ${r.shown ?? ''} |`);
    });
  }
  return out.join('\n') + '\n';
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(table(parse(readFileSync(process.argv[2], 'utf8'))));
}
