// The capture of the viewed tab and one WebRTC connection per viewer. Commands come from Dreamshift as td.* calls;
// messages for a viewer (offer, ICE candidates) go back through the binding taskdeskVideo (Runtime.addBinding).
// Best practice for screen content: contentHint "detail" (keeps text sharp, lowers the frame rate first when the
// link is slow), H.264 first (hardware decode on the iPhone), Chrome's own bandwidth estimation and adaptation.

const td = (globalThis.td = { track: null, size: null, peers: new Map() });
const signal = (vid, msg) => globalThis.taskdeskVideo?.(JSON.stringify({ vid, ...msg }));
const MAX_BITRATE = 8_000_000;

td.capture = async (streamId, w, h) => {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId, maxWidth: w, maxHeight: h, minWidth: Math.min(w, 320), minHeight: Math.min(h, 320), maxFrameRate: 30 } },
  });
  const track = stream.getVideoTracks()[0];
  track.contentHint = 'detail';
  const old = td.track;
  td.track = track;
  td.size = { w, h };
  for (const p of td.peers.values()) await p.sender.replaceTrack(track);
  if (old) old.stop();
  return track.getSettings();
};

/** Ends the capture (the tab can only be captured once: a new size or tab needs the old one gone first). */
td.release = () => {
  if (td.track) td.track.stop();
  td.track = null;
  return true;
};

td.resize = async (w, h) => {
  if (!td.track) return null;
  td.size = { w, h };
  await td.track.applyConstraints({ width: { max: w }, height: { max: h }, frameRate: { max: 30 } }).catch(() => {});
  return td.track.getSettings();
};

td.addViewer = async (vid) => {
  td.removeViewer(vid);
  const pc = new RTCPeerConnection({ iceServers: [] });
  const tr = pc.addTransceiver(td.track ?? 'video', { direction: 'sendonly' });
  const caps = RTCRtpSender.getCapabilities?.('video')?.codecs ?? [];
  const pref = (c) => (/h264/i.test(c.mimeType) ? 0 : /vp8/i.test(c.mimeType) ? 1 : /vp9/i.test(c.mimeType) ? 2 : 3);
  if (caps.length) tr.setCodecPreferences([...caps].sort((a, b) => pref(a) - pref(b)));
  const params = tr.sender.getParameters();
  params.degradationPreference = 'maintain-resolution';
  params.encodings = [{ ...(params.encodings?.[0] ?? {}), maxBitrate: MAX_BITRATE, maxFramerate: 30 }];
  await tr.sender.setParameters(params).catch(() => {});
  pc.onicecandidate = (e) => signal(vid, { candidate: e.candidate ? e.candidate.toJSON() : null });
  pc.onconnectionstatechange = () => signal(vid, { state: pc.connectionState });
  td.peers.set(vid, { pc, sender: tr.sender });
  await pc.setLocalDescription(await pc.createOffer());
  signal(vid, { sdp: pc.localDescription.toJSON() });
  return true;
};

td.signal = async (vid, msg) => {
  const p = td.peers.get(vid);
  if (!p) return false;
  if (msg.sdp) await p.pc.setRemoteDescription(msg.sdp);
  else if (msg.candidate) await p.pc.addIceCandidate(msg.candidate).catch(() => {});
  return true;
};

td.removeViewer = (vid) => {
  const p = td.peers.get(vid);
  if (!p) return false;
  td.peers.delete(vid);
  p.pc.close();
  if (!td.peers.size && td.track) {
    td.track.stop();
    td.track = null;
  }
  return true;
};

td.stats = async (vid) => {
  const p = td.peers.get(vid);
  if (!p) return null;
  const out = {};
  (await p.pc.getStats()).forEach((r) => {
    if (r.type === 'outbound-rtp') Object.assign(out, { frames: r.framesEncoded, w: r.frameWidth, h: r.frameHeight, fps: r.framesPerSecond, codec: r.codecId, limit: r.qualityLimitationReason, bytes: r.bytesSent });
  });
  return out;
};
