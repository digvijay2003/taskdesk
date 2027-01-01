// Reading a file a person or a repository controls, from the service itself: opened once, never through a link at its
// end and never blocking, every check on what was opened. The one implementation is kit/lib/safefile.mjs (the kit's
// own code that runs in the service, such as the PreToolUse hooks, needs it too). Tested in safefile.test.ts.

export { isInside, openNoWait, openSafe, OWN_FILE_MAX, readJsonFile, readSafe, readTextHead, readTextSafe, readUpTo, REPO_FILE_MAX, type Opened, type SafeOpts } from '../kit/lib/safefile.mjs';
