// Dreamshift's live video (server/livevideo.ts drives this over the browser's debugging pipe; nothing here runs on its
// own). The service worker finds the viewed tab, hands out a capture id for it and keeps the offscreen document that
// does the capture and the WebRTC connections.

// The viewed tab is found by livevideo.ts itself (findTabJs, run in this worker), so a kept Chrome runs the current rule.

/** A one-time id to capture this tab (Chrome allows it only for an allowlisted extension: --allowlisted-extension-id). */
self.tdStreamId = (tabId) =>
  new Promise((res, rej) =>
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => (id ? res(id) : rej(new Error(chrome.runtime.lastError?.message ?? 'no capture id')))),
  );

/** The offscreen document with the capture and the peer connections (one per Chrome). */
self.tdOffscreen = async () => {
  if (await chrome.offscreen.hasDocument()) return true;
  await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA'], justification: 'Live view of the server browser' });
  return true;
};
