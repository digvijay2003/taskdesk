// A key meant for the previous app could archive a chat or submit a reply.
// Intercept it before Electron dispatches page events or menu shortcuts.
function installFrontGuard(win, now = () => performance.now()) {
  let pending = false;
  let until = 0;
  const block = (event) => {
    if (now() < until) event.preventDefault();
  };
  win.webContents.on('before-input-event', block);
  win.webContents.on('did-attach-webview', (_, guest) => guest.prependListener('before-input-event', block));
  win.on('focus', () => {
    // Activation can be asynchronous. Give the user a full second from focus,
    // but expire an unsuccessful request so a later manual switch stays instant.
    if (pending && now() < until) until = now() + 1000;
    pending = false;
  });
  win.on('blur', () => {
    pending = false;
    until = 0;
  });
  return () => {
    pending = true;
    until = now() + 1000;
  };
}

module.exports = { installFrontGuard };
