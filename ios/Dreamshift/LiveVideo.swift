import SwiftUI
import WebKit

/// The live view as video (WebRTC). The server browser's Chrome captures the viewed tab and sends it (server/livevideo.ts);
/// a small invisible WebKit view is the receiving end (WebKit has WebRTC built in, H.264 decoded in hardware). Offer,
/// answer and ICE candidates go over the live view's WebSocket ({t:"rtc"}). Touches never reach this view: the stage's
/// gestures stay native, only the picture comes from here.
@MainActor
final class LiveVideoPeer: NSObject, WKScriptMessageHandler {
    let webView: WKWebView
    /// A message for the server ({sdp} or {candidate}); the caller adds "t": "rtc".
    var toServer: (([String: Any]) -> Void)?
    /// The video plays (true) or stopped (false).
    var onPlaying: ((Bool) -> Void)?
    private var ready = false
    private var pending: [String] = []
    private var onReady: (() -> Void)?

    override init() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .nonPersistent()
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        config.userContentController.add(WeakHandler(self), name: "rtc")
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.isScrollEnabled = false
        webView.isUserInteractionEnabled = false
    }

    /// A fresh peer connection (a new socket); `ready` runs once the page can take the server's offer.
    func restart(ready: @escaping () -> Void) {
        self.ready = false
        pending = []
        onReady = ready
        onPlaying?(false)
        // A secure origin: WebRTC needs one. Nothing is loaded from it.
        webView.loadHTMLString(Self.page, baseURL: URL(string: "https://taskdesk.invalid/"))
    }

    func stop() {
        ready = false
        pending = []
        onReady = nil
        webView.loadHTMLString("", baseURL: nil)
    }

    /// The server's offer or ICE candidate (the whole {t:"rtc", …} message as JSON).
    func signal(_ json: String) {
        guard ready else { pending.append(json); return }
        webView.evaluateJavaScript("onSignal(\(json))", completionHandler: nil)
    }

    nonisolated func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let text = message.body as? String, let data = text.data(using: .utf8),
              let m = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        Task { @MainActor in self.handle(m) }
    }

    private func handle(_ m: [String: Any]) {
        if m["ready"] as? Bool == true {
            ready = true
            onReady?()
            onReady = nil
            for p in pending { signal(p) }
            pending = []
        } else if let playing = m["playing"] as? Bool {
            onPlaying?(playing)
        } else if m["sdp"] != nil || m["candidate"] != nil {
            toServer?(m)
        }
    }

    private static let page = """
    <!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>html,body{margin:0;height:100%;background:transparent;overflow:hidden}video{width:100%;height:100%;object-fit:fill;display:block}</style>
    <video id="v" autoplay playsinline muted></video>
    <script>
    const post = (m) => window.webkit.messageHandlers.rtc.postMessage(JSON.stringify(m));
    const pc = new RTCPeerConnection();
    pc.onicecandidate = (e) => { if (e.candidate) post({ candidate: e.candidate.toJSON() }); };
    pc.ontrack = (e) => { v.srcObject = e.streams[0] || new MediaStream([e.track]); v.play().catch(() => {}); };
    pc.onconnectionstatechange = () => { if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) post({ playing: false }); };
    v.onplaying = () => post({ playing: true });
    window.onSignal = async (m) => {
      try {
        if (m.sdp) {
          await pc.setRemoteDescription(m.sdp);
          await pc.setLocalDescription(await pc.createAnswer());
          post({ sdp: pc.localDescription.toJSON() });
        } else if (m.candidate) await pc.addIceCandidate(m.candidate);
      } catch (e) {}
    };
    post({ ready: true });
    </script>
    """
}

/// WKUserContentController keeps its handler strongly; this breaks the cycle.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: (any WKScriptMessageHandler)?
    init(_ target: any WKScriptMessageHandler) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { target?.userContentController(c, didReceive: m) }
}

/// The video in the stage, at the picture's place and size (zoom included).
struct LiveVideoView: UIViewRepresentable {
    let peer: LiveVideoPeer
    func makeUIView(context: Context) -> WKWebView { peer.webView }
    func updateUIView(_ v: WKWebView, context: Context) {}
}
