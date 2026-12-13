// Writes docs/setup-flow.md from the setup wizard's data (web/setupflow.ts flowMarkdown). web/setupflow.test.ts fails
// when the doc is stale. Usage: node scripts/setup-flow-doc.mjs
import { writeFileSync } from 'node:fs';
import { flowMarkdown } from '../web/setupflow.ts';

writeFileSync(new URL('../docs/setup-flow.md', import.meta.url), flowMarkdown());
console.log('wrote docs/setup-flow.md');
