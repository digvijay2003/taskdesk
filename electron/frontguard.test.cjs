const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { installFrontGuard } = require('./frontguard.cjs');

function setup() {
  const win = new EventEmitter();
  win.webContents = new EventEmitter();
  let time = 0;
  const raise = installFrontGuard(win, () => time);
  function blocked(target = win.webContents, type = 'keyDown') {
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    target.emit('before-input-event', event, { type, key: 'e' });
    return event.defaultPrevented;
  }
  return { win, raise, blocked, advance: ms => { time += ms; } };
}

test('automatic raise guards the first full second from focus, including embedded pages', () => {
  const { win, raise, blocked, advance } = setup();
  const guest = new EventEmitter();
  win.webContents.emit('did-attach-webview', {}, guest);
  raise();
  assert.equal(blocked(), true);
  advance(200);
  win.emit('focus');
  advance(999);
  assert.equal(blocked(), true);
  assert.equal(blocked(guest, 'keyUp'), true);
  advance(1);
  assert.equal(blocked(), false);
  assert.equal(blocked(guest), false);
});

test('manual focus stays immediate, including after a blur or failed raise', () => {
  const { win, raise, blocked, advance } = setup();
  win.emit('focus');
  assert.equal(blocked(), false);
  win.emit('blur');
  raise();
  win.emit('focus');
  win.emit('blur');
  win.emit('focus');
  assert.equal(blocked(), false);
  win.emit('blur');
  raise();
  advance(1500);
  win.emit('focus');
  assert.equal(blocked(), false);
});
