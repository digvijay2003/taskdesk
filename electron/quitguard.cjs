// While the app quits, nothing may start it again (mesh.cjs portPlan has the why: an update's ShipIt gives up, or macOS
// finds a half-replaced app, #926, #929). This holds the "quitting" state, and makes sure it never outlives a quit
// that did not happen: an install that failed (the updater's error after quitAndInstall), or a quit nobody finished.
// A page with unsaved changes asks before it is left (`willPreventUnload`), except once a quit began. Pure, tested in quitguard.test.cjs.

/** The longest a quit may take: a process still alive this long after the quit began goes on as if none began. */
const QUIT_MAX_MS = 60_000;

/**
 * `timers`: { set(fn, ms), clear(handle) } (setTimeout/clearTimeout by default). `log(text)`.
 * Returns { quitting(), begin(reason), cancel(reason), willPreventUnload(event, ask) }.
 */
function createQuitGuard({ timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h) }, maxMs = QUIT_MAX_MS, log = () => {} } = {}) {
  let on = false;
  let timer = null;
  const stopTimer = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };
  const cancel = (reason) => {
    if (!on) return;
    on = false;
    stopTimer();
    log(`the quit did not happen (${reason}): the app goes on`);
  };
  return {
    quitting: () => on,
    begin(reason) {
      if (!on) log(`quitting (${reason})`);
      on = true;
      stopTimer();
      timer = timers.set(() => {
        timer = null;
        cancel('still running after the quit began');
      }, maxMs);
      timer?.unref?.();
    },
    cancel,
    // A page's beforeunload would stop the quit halfway (windows closed, helpers ended, the app still there): once
    // the quit began, it goes through without asking. Otherwise ask before leaving.
    willPreventUnload(event, ask) {
      if (on || ask?.()) event.preventDefault();
    },
  };
}

module.exports = { QUIT_MAX_MS, createQuitGuard };
