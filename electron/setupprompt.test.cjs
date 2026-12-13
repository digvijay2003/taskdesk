// "Copy for my agent" (#1333): the app's copy of web/setupprompt.ts offers a prompt only when there is a problem to hand
// over, as the tour does. That the prompt is the tour's word for word: web/setupprompt.test.ts. The separate setup window
// that used it is gone (the tour's server wizard shows the setup now); the copy stays while that web test runs it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { viewOf } = require('./setupclaim.cjs');
const { agentPrompt } = require('./setupprompt.cjs');

const server = { ip: '192.0.2.10', meshHost: '192-0-2-10.sslip.io', provider: 'hetzner' };
const failed = viewOf({ steps: [{ id: 'install', status: 'failed', text: 'apt-get exited with 100' }], server, log: ['E: Unable to locate package libfoo1'] });

test('a prompt for a failed step, closed ports or an error', () => {
  assert.ok(agentPrompt(failed).includes('E: Unable to locate package libfoo1'));
  assert.ok(agentPrompt(viewOf({ steps: [], server, log: [] }, { checks: { tcp: 'fail' } })));
  assert.ok(agentPrompt(viewOf(null, { error: 'The setup relay did not answer.' })));
});

test('none while all goes well or once the watch is over', () => {
  assert.ok(!agentPrompt(viewOf({ steps: [{ id: 'code', status: 'running' }], server, log: [] })));
  assert.ok(!agentPrompt({ ...viewOf({ joined: true, steps: [], server, log: ['x'] }), error: 'old' }));
});
