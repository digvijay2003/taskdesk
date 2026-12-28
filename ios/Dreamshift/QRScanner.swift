import AVFoundation
import SwiftUI
import UIKit

/// The camera's state for the pairing scanner: asked on first show (NSCameraUsageDescription), denied → manual entry.
enum CameraAccess {
    case unknown, granted, denied, unavailable

    static var current: CameraAccess {
        guard AVCaptureDevice.default(for: .video) != nil else { return .unavailable }  // the simulator, an iPad without camera
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: return .granted
        case .notDetermined: return .unknown
        default: return .denied
        }
    }

    /// Asks once (the system prompt), later only reads the answer.
    static func request() async -> CameraAccess {
        if current == .unknown { _ = await AVCaptureDevice.requestAccess(for: .video) }
        return current
    }
}

/// A live camera view that reports every QR code it reads (AVFoundation, no extra library). `onCode` runs on the main
/// thread; the same code is reported again only after it left the picture for a moment. `onSeen` (optional) gets every
/// camera frame's code (nil: none), after `onCode`: to tell a code that stays in the picture from one that came back.
struct QRScanner: UIViewRepresentable {
    var onCode: (String) -> Void
    var onSeen: ((String?) -> Void)? = nil

    func makeUIView(context: Context) -> ScannerView {
        let v = ScannerView()
        v.onCode = onCode
        v.onSeen = onSeen
        v.start()
        return v
    }

    func updateUIView(_ v: ScannerView, context: Context) {
        v.onCode = onCode
        v.onSeen = onSeen
    }

    static func dismantleUIView(_ v: ScannerView, coordinator: ()) { v.stop() }

    final class ScannerView: UIView, AVCaptureMetadataOutputObjectsDelegate {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        private var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
        private let session = AVCaptureSession()
        private let queue = DispatchQueue(label: "dev.taskdesk.qr")
        private var last: String?
        var onCode: ((String) -> Void)?
        var onSeen: ((String?) -> Void)?

        func start() {
            preview.session = session
            preview.videoGravity = .resizeAspectFill
            backgroundColor = .black
            let session = session
            let delegate = self
            queue.async {
                guard let cam = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: cam) else { return }
                session.beginConfiguration()
                if session.canAddInput(input) { session.addInput(input) }
                let out = AVCaptureMetadataOutput()
                if session.canAddOutput(out) {
                    session.addOutput(out)
                    out.setMetadataObjectsDelegate(delegate, queue: .main)
                    if out.availableMetadataObjectTypes.contains(.qr) { out.metadataObjectTypes = [.qr] }
                }
                session.commitConfiguration()
                session.startRunning()
            }
        }

        func stop() {
            let session = session
            queue.async { if session.isRunning { session.stopRunning() } }
        }

        func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
            let code = objects.compactMap { ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }.first
            defer {
                last = code
                onSeen?(code)
            }
            guard let code, code != last else { return }
            onCode?(code)
        }
    }
}
