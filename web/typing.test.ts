import { test } from 'node:test';
import assert from 'node:assert/strict';

// No DOM in these tests: a tiny Element whose closest() matches by tag name, class or attribute along its parents.
class El {
  tagName: string;
  parent: El | null;
  cls: string;
  attrs: Record<string, string>;
  constructor(tagName: string, parent: El | null = null, cls = '', attrs: Record<string, string> = {}) {
    this.tagName = tagName;
    this.parent = parent;
    this.cls = cls;
    this.attrs = attrs;
  }
  matches(sel: string) {
    return sel.split(',').map((s) => s.trim()).some((s) => {
      if (s.startsWith('.')) return s.slice(1).split('.').every((c) => this.cls.split(' ').includes(c));
      const attr = /^\[([\w-]+)(?:=([\w-]+))?\]$/.exec(s);
      if (attr) return attr[1] in this.attrs && (attr[2] === undefined || this.attrs[attr[1]] === attr[2]);
      if (s.startsWith('[contenteditable]')) return 'contenteditable' in this.attrs && this.attrs.contenteditable !== 'false';
      return this.tagName.toLowerCase() === s;
    });
  }
  closest(sel: string): El | null {
    for (let e: El | null = this; e; e = e.parent) if (e.matches(sel)) return e;
    return null;
  }
}
(globalThis as any).Element = El;
const doc = { activeElement: null as El | null };
(globalThis as any).document = doc;
const { inField, inOverlay, isTyping } = await import('./typing.ts');

const body = new El('BODY');
const key = (target: El) => ({ target }) as unknown as Event;

test('text fields, selects, editable text and the terminal are fields', () => {
  for (const el of [new El('INPUT', body), new El('TEXTAREA', body), new El('SELECT', body), new El('DIV', body, '', { contenteditable: 'true' }), new El('SPAN', new El('DIV', body, 'term'))])
    assert.equal(inField(el as unknown as Element), true, el.tagName);
  assert.equal(inField(new El('DIV', body, '', { contenteditable: 'false' }) as unknown as Element), false);
  assert.equal(inField(new El('BUTTON', body) as unknown as Element), false);
  assert.equal(inField(null), false);
});

test('a key the preview passes on (target body, focus on its <webview> or iframe) is typing, not a shortcut', () => {
  for (const tag of ['WEBVIEW', 'IFRAME']) {
    doc.activeElement = new El(tag, body);
    assert.equal(isTyping(key(body)), true, tag);
    assert.equal(isTyping(), true, tag);
  }
});

test('a key on the page with nothing focused is a shortcut', () => {
  doc.activeElement = body;
  assert.equal(isTyping(key(body)), false);
  assert.equal(isTyping(key(new El('INPUT', body))), true);
});

test('a key inside an open dropdown, menu or popover belongs to it, not to the page keys', () => {
  doc.activeElement = null;
  const portal = new El('DIV', body, '', { 'data-radix-popper-content-wrapper': '' });
  const item = new El('DIV', new El('DIV', portal, '', { 'data-slot': 'select-content' }), '', { role: 'option' });
  assert.equal(inOverlay(key(item)), true);
  assert.equal(isTyping(key(item)), true);
  const menu = new El('DIV', new El('DIV', body, '', { 'data-slot': 'dropdown-menu-content' }));
  assert.equal(inOverlay(key(menu)), true);
  const picker = new El('BUTTON', new El('SPAN', body, 'select open'));
  assert.equal(inOverlay(key(picker)), true);
  assert.equal(inOverlay(key(new El('BUTTON', new El('SPAN', body, 'select')))), false);
  assert.equal(inOverlay(key(new El('BUTTON', body))), false);
  doc.activeElement = item;
  assert.equal(inOverlay(key(body)), true, 'the focus counts too');
  doc.activeElement = null;
  const trigger = new El('BUTTON', body, '', { role: 'combobox' });
  const press = (k: string) => ({ target: trigger, key: k }) as unknown as Event;
  assert.equal(inOverlay(press('Enter')), true, 'Enter opens the dropdown');
  assert.equal(inOverlay(press('ArrowDown')), true);
  assert.equal(inOverlay(press('j')), false, 'J still moves the page');
  assert.equal(inOverlay(press('Escape')), false);
  doc.activeElement = null;
});
