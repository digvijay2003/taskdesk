// "Copy for my agent" once of the separate "Set up a new server" window (now gone: the tour's wizard uses web/setupprompt.ts;
// this copy stays only for web/setupprompt.test.ts): the setup's problem as a prompt for a coding agent, in English like every prompt.
// A copy of web/setupprompt.ts, which the tour's watch screen uses: the app's files cannot load web code.
// web/setupprompt.test.ts runs both on the same views, so change them together (#1333).

/** The phases after which the watch is over: no problem to hand to an agent (the page hides its checks then too). */
const ENDED = ['joined', 'gone', 'tampered', 'expired', 'noreport'];

/** For a coding agent: the failed step and the server's log, to find out what went wrong. */
function failurePrompt(v) {
  const failed = v.steps.find((s) => s.status === 'failed');
  return [
    `My new Dreamshift server's setup stopped${failed ? ` at "${failed.label}"` : ''}${failed?.text ? `: ${failed.text}` : '.'}`,
    v.server.ip ? `The server: ${[v.server.ip, v.server.meshHost, v.server.providerName].filter(Boolean).join(' · ')} (Ubuntu 24.04).` : '',
    'Find out why from the log below (and on the server if you can reach it), and tell me how to fix it. The installer is https://dreamshift.dev/install.sh; running it again on the server goes on where it stopped.',
    '',
    'What the server logged:',
    '```',
    ...v.log,
    '```',
    '',
  ]
    .filter((l, i) => l || i > 2)
    .join('\n');
}

/** For a coding agent: the server is not reachable (firewall) or the watch shows an error; what to open and where. */
function fixPrompt(v) {
  const where = [v.server.ip, v.server.meshHost, v.server.provider !== 'other' ? v.server.providerName : ''].filter(Boolean).join(' · ');
  const port = (x) => (x === 'ok' ? 'open' : x === 'fail' ? 'closed' : 'not checked yet');
  return [
    `My new Dreamshift server${where ? ` (${where}, Ubuntu 24.04)` : ''} is installing itself, and the Dreamshift desktop app reports a problem.`,
    v.error ? `The app shows: ${v.error}` : null,
    v.checks.tcp || v.checks.udp ? `Checked from my computer: 443/tcp ${port(v.checks.tcp)}, 3478/udp ${port(v.checks.udp)}.` : null,
    v.fix ? `The app's hint for ${v.fix.name}: open ${v.fix.ports}. ${v.fix.text}` : null,
    '',
    'The server must accept 443/tcp, 8444/tcp, 3478/udp and 41642/udp inbound from anywhere. Open them in the firewall in front of it (the provider\'s cloud firewall or security group) with the provider\'s CLI or API and my existing login, or tell me exactly where to click in its console. Never ask me to paste an API token into the chat. Do not reinstall the server: the install goes on by itself once the ports are open, and the app joins it when it is ready.',
    ...(v.log.length ? ['', 'What the server logged:', '```', ...v.log, '```'] : []),
    '',
  ]
    .filter((l) => l !== null)
    .join('\n');
}

/** The watch's one "Copy for my agent": a failed step's log first, else the reachability problem or error. */
function helpPrompt(v) {
  if (!v) return '';
  if (v.phase === 'failed' && v.log.length) return failurePrompt(v);
  if (v.fix || v.error) return fixPrompt(v);
  return '';
}

/** What the window's button copies: nothing once the watch is over (as the tour, web/ServerWizard.tsx). */
function agentPrompt(v) {
  return v && !ENDED.includes(v.phase) ? helpPrompt(v) : '';
}

module.exports = { ENDED, failurePrompt, fixPrompt, helpPrompt, agentPrompt };
