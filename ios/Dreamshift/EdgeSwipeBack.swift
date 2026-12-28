import SwiftUI
import UIKit

/// The swipe in from the left edge that goes back, for a page that is not pushed onto a navigation stack: a tile page
/// of Chats (Later, Scheduled, Archived) and the steps of a wizard swap their content in place, so iOS's own swipe
/// (interactive pop) has nothing to pop there. This adds the same swipe and runs the page's own back action.
/// Pushed pages keep the system's swipe (the UINavigationController extension in TaskListView.swift).
extension View {
    func edgeSwipeBack(enabled: Bool = true, _ action: @escaping () -> Void) -> some View {
        background(EdgeSwipeInstaller(enabled: enabled, action: action).frame(width: 0, height: 0).allowsHitTesting(false))
    }
}

/// A UIKit edge pan on the view of the page's own view controller: it never takes a tap, a vertical scroll or a row's
/// swipe away from the page, and a sheet or a pushed page over it covers it, so it fires only on the page in sight.
private struct EdgeSwipeInstaller: UIViewRepresentable {
    var enabled: Bool
    var action: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> Probe {
        let v = Probe()
        v.isUserInteractionEnabled = false
        v.coordinator = context.coordinator
        return v
    }

    func updateUIView(_ v: Probe, context: Context) {
        context.coordinator.enabled = enabled
        context.coordinator.action = action
        v.attach()
    }

    static func dismantleUIView(_ v: Probe, coordinator: Coordinator) { coordinator.detach() }

    final class Probe: UIView {
        weak var coordinator: Coordinator?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            attach()
        }

        func attach() {
            guard let coordinator else { return }
            guard window != nil, let host = pageView() else { coordinator.detach(); return }
            coordinator.attach(to: host)
        }

        /// The view of the nearest view controller: the page this probe sits in (a column, a sheet, a tab).
        private func pageView() -> UIView? {
            var r: UIResponder? = next
            while let n = r {
                if let vc = n as? UIViewController { return vc.view }
                r = n.next
            }
            return nil
        }
    }

    @MainActor final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var enabled = false
        var action: () -> Void = {}
        private var pan: UIScreenEdgePanGestureRecognizer?

        func attach(to view: UIView) {
            if let pan, pan.view === view { return }
            detach()
            let p = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(swiped(_:)))
            p.edges = .left
            p.delegate = self
            view.addGestureRecognizer(p)
            pan = p
        }

        func detach() {
            if let pan { pan.view?.removeGestureRecognizer(pan) }
            pan = nil
        }

        @objc private func swiped(_ g: UIScreenEdgePanGestureRecognizer) {
            guard g.state == .ended, let v = g.view else { return }
            // Far enough in, or flicked: the same thresholds as feel right for the system's own swipe.
            let dx = g.translation(in: v).x, speed = g.velocity(in: v).x
            if dx > 60 || speed > 500 { action() }
        }

        func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool { enabled }

        /// A list's scroll and its rows' swipe wait until the edge swipe has failed (it fails at once away from the edge).
        func gestureRecognizer(_ g: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
            other.view is UIScrollView
        }
    }
}
