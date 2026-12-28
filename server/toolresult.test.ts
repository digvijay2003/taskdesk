// GitHub's get_file_contents returns the file as an embedded resource.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolResultText } from './toolresult.ts';

test('an embedded resource gives its text', () => {
  assert.match(
    toolResultText([{ type: 'resource', resource: { uri: 'repo://octo/demo/contents/README.md', mimeType: 'text/plain', text: 'The launch code is 4711.' } }]),
    /The launch code is 4711\./,
  );
});
