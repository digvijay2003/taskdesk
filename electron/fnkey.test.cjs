// The fn helper (native/fnkey.swift) must not check Accessibility when it starts: on current macOS AXIsProcessTrusted()
// alone adds Dreamshift to Privacy & Security › Accessibility (off) with no prompt, before the person chose dictation or
// computer use (#1426). The check belongs only in the functions that run when the person dictates.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'native', 'fnkey.swift'), 'utf8');

/** The body of `func name(…) { … }`, found by matching braces. */
function body(name) {
  const start = src.search(new RegExp(`\\bfunc ${name}\\(`));
  assert.ok(start >= 0, `func ${name} is in fnkey.swift`);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(i, j + 1);
  }
  throw new Error(`no end of func ${name}`);
}

const AX = /AXIsProcessTrusted(WithOptions)?\s*\(/g;
const code = (s) => s.replace(/\/\/[^\n]*/g, ''); // comments may name the call

test('the fn helper checks Accessibility only in paste() and focusKind() (#1426)', () => {
  const inPaste = (code(body('paste')).match(AX) || []).length;
  const inFocus = (code(body('focusKind')).match(AX) || []).length;
  assert.ok(inPaste >= 1, 'paste() checks Accessibility before it pastes');
  assert.ok(inFocus >= 1, 'focusKind() checks Accessibility before it reads the focused element');
  assert.equal((code(src).match(AX) || []).length, inPaste + inFocus, 'no Accessibility check anywhere else, such as at start');
});

test('the start line still reports Input Monitoring for the log', () => {
  assert.match(code(src), /say\("perm listen=\\\(CGPreflightListenEventAccess\(\)\)"\)/);
});
