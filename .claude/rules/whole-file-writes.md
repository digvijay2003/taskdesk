---
paths:
  - "kit/lib/writeatomic.cjs"
  - "electron/writeatomic.cjs"
  - "kit/test/writeatomic.test.mjs"
  - "scripts/server/lib.sh"
  - "scripts/write-whole.test.mjs"
---

Writing a file whole: the Node rule (`writeFileAtomic` / `writeFileAtomicAsync`, what is not a whole-file write) is in CLAUDE.md. Here its shell side and the clean-up of what a killed write leaves.

- Shell: the server scripts write a file whole with `write_whole FILE MODE [OWNER] < content` in `scripts/server/lib.sh`: a temp file of its own beside FILE, OWNER (`user`, `user:group`, `:group` or `--reference=FILE`; any other dash argument is refused) and mode set before it is filled, an fsync of the file and its folder (`sync FILE`, not `sync -f`, which flushes the whole file system), the temp file removed on a failure and on INT, TERM or HUP. Root writes into folders other users own, so no step follows a link: the temp file is made new with noclobber (O_EXCL) and kept open on fd 3, chown and chmod go to `/proc/self/fd/3`, and `mv -fT` replaces a link at FILE, also one to a folder. Linux only (GNU mv, /proc), like every script that sources lib.sh. It writes also in a dry run; the caller decides. `write_file`, `set_env` and `keep_setting` write through it (`write_file` sets `CHANGED` for its caller also at the end of a pipe: lib.sh sets `lastpipe`, so the pipe's last part runs in the caller's shell), and so do `install-server.sh` and `update-server.sh`, which source lib.sh (`DRY_RUN=0` in install-server.sh: it has no dry run). A producer that can fail (jq) runs into a variable first where a half output must not land: a pipe into `write_whole` renames whatever arrived.
- A script that runs alone without lib.sh (`install.sh`, `update-mac.sh` on a Mac; `reboot-if-needed.sh`, `signin-cert-copy.sh` as copies in /usr/local) keeps its own temp file and rename, with the reason on the line above it.
- Temp files of killed writes: a process killed between the write and the rename leaves `.<name>.<pid>.<12 hex>.tmp` beside the file (`tmpPid` reads the name). `sweepTmp` (same file) removes them: only our temp names, plain files owned by this user, never through a link, folders breadth first, at most 4 levels and 20 000 entries, node_modules and .git skipped; only when the change time is over an hour old AND the pid no longer runs (an hour covers a writer this machine cannot see, the pid one that was stopped; the change time, as a write may set the modification time into the past before its rename). The service runs it once after it listens (`sweepWriteLeftovers` in `server/index.ts`) over its data folder and, on a computer, the memory store when it lies outside it; on a shared server the people's memory stores are theirs, not the service's. Tests `kit/test/writeatomic.test.mjs`, `scripts/write-whole.test.mjs`.

See also: `memory`, `store-terminal-env`.
