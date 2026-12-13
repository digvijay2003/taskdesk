// The setup progress' "Copy the problem for my coding agent" (the wizard's S5, web/ServerWizard.tsx): the problem as a
// prompt for a coding agent, in English like every prompt. electron/setupprompt.cjs keeps a copy of these builders;
// web/setupprompt.test.ts runs both on the same views, so change them together (#1333).
import type { SetupView } from './setupapp.ts';

/** For a coding agent: the failed step and the server's log, to find out what went wrong. */
export function failurePrompt(v: SetupView): string {
  const failed = v.steps.find((s) => s.status === 'failed');
  return [
    `My new Taskdesk server's setup stopped${failed ? ` at "${failed.label}"` : ''}${failed?.text ? `: ${failed.text}` : '.'}`,
    v.server.ip ? `The server: ${[v.server.ip, v.server.meshHost, v.server.providerName].filter(Boolean).join(' · ')} (Ubuntu 24.04).` : '',
    'Find out why from the log below (and on the server if you can reach it), and tell me how to fix it. The installer is https://taskdesk.dev/install.sh; running it again on the server goes on where it stopped.',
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
export function fixPrompt(v: SetupView): string {
  const where = [v.server.ip, v.server.meshHost, v.server.provider !== 'other' ? v.server.providerName : ''].filter(Boolean).join(' · ');
  const port = (x?: string) => (x === 'ok' ? 'open' : x === 'fail' ? 'closed' : 'not checked yet');
  return [
    `My new Taskdesk server${where ? ` (${where}, Ubuntu 24.04)` : ''} is installing itself, and the Taskdesk desktop app reports a problem.`,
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

/** The watch screen's one "Copy for my agent": a failed step's log first, else the reachability problem or error. */
export function helpPrompt(v: SetupView | undefined): string {
  if (!v) return '';
  if (v.phase === 'failed' && v.log.length) return failurePrompt(v);
  if (v.fix || v.error) return fixPrompt(v);
  return '';
}
