import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserTabsReady, tabForUrl } from './tabpick.ts';

const tabs = [
  { id: 'g1', url: 'https://www.google.com/' },
  { id: 'cap', url: 'https://signin.aws.amazon.com/captcha?x=1', task: 'aws', at: 2 },
  { id: 'old', url: 'https://example.com/a', task: 'aws', at: 1 },
  { id: 'other', url: 'https://portal.aws.amazon.com/signup', task: 'b', at: 3 },
  { id: 'loose', url: 'https://docs.example.org/page#top' },
];

test("a task's own tab on the site shows; it is not navigated away and no tab is added", () => {
  assert.deepEqual(tabForUrl(tabs, 'aws', 'https://signin.aws.amazon.com/signup'), { show: 'cap' });
  assert.deepEqual(tabForUrl(tabs, 'aws', 'https://example.com/a#x'), { show: 'old' });
});

test('no own tab: a free tab on that address, else an empty tab, else a new one; never another task\'s tab', () => {
  assert.deepEqual(tabForUrl(tabs, 'c', 'https://docs.example.org/page'), { show: 'loose', claim: true });
  assert.deepEqual(tabForUrl(tabs, 'c', 'https://portal.aws.amazon.com/signup'), { nav: 'g1', claim: true });
  assert.deepEqual(tabForUrl(tabs.slice(1), 'c', 'https://portal.aws.amazon.com/signup'), { open: true });
});

test('no address: the task\'s newest tab, else an empty one, else a new one', () => {
  assert.deepEqual(tabForUrl(tabs, 'aws', null), { show: 'cap' });
  assert.deepEqual(tabForUrl(tabs, 'c', null), { show: 'g1', claim: true });
  assert.deepEqual(tabForUrl(tabs.slice(1), 'c', undefined), { open: true });
});

test('without a task any tab on the address shows', () => {
  assert.deepEqual(tabForUrl(tabs, null, 'https://portal.aws.amazon.com/signup/'), { show: 'other', claim: false });
  assert.deepEqual(tabForUrl(tabs, null, 'https://new.example/'), { nav: 'g1', claim: false });
});

test('the active empty tab is reused first', () => {
  const t = [{ id: 'a', url: 'about:blank' }, { id: 'b', url: 'https://www.google.com/' }];
  assert.deepEqual(tabForUrl(t, 'x', 'https://x.example/', 'b'), { nav: 'b', claim: true });
});

test('the tab on the asked address wins over the task\'s newer tab on another site (any browser context)', () => {
  const own = [
    { id: 'reddit', url: 'https://www.reddit.com/settings/profile', task: 's', at: 1 },
    { id: 'linkedin', url: 'https://www.linkedin.com/company/1/admin/dashboard/', task: 's', at: 5 },
  ];
  assert.deepEqual(tabForUrl(own, 's', 'https://www.reddit.com/settings/profile'), { show: 'reddit' });
  assert.deepEqual(tabForUrl(own, 's', null), { show: 'linkedin' });
});

test('a link opened during reconnect waits for the new socket’s tab list (#3566)', () => {
  const previous = { readyState: WebSocket.CLOSED };
  const current = { readyState: WebSocket.OPEN };
  assert.equal(browserTabsReady(previous, previous), false);
  assert.equal(browserTabsReady(current, previous), false);
  assert.equal(browserTabsReady(current, current), true);
});
