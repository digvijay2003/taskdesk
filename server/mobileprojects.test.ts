// The phone listener's calls for Projects (web/projects.ts): read only, nothing that changes a project.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allowed } from './mobile.ts';

test('the phone reads projects and a project’s chats, and changes none', () => {
  assert.equal(allowed('GET', ['api', 'projects']), true);
  assert.equal(allowed('GET', ['api', 'tasks']), true);
  assert.equal(allowed('POST', ['api', 'tasks']), true);
  assert.equal(allowed('POST', ['api', 'projects']), false);
  assert.equal(allowed('GET', ['api', 'projects', 'p1', 'files']), false);
  assert.equal(allowed('POST', ['api', 'projects', 'p1', 'files']), false);
  assert.equal(allowed('POST', ['api', 'settings']), false);
  // The list's filter menu sets only how it sorts.
  assert.equal(allowed('POST', ['api', 'settings', 'sidebar-sort']), true);
  assert.equal(allowed('GET', ['api', 'settings', 'sidebar-sort']), false);
});
