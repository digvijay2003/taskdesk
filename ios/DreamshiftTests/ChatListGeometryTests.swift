import UIKit
import XCTest
@testable import Dreamshift

/// Pure geometry tests for `ChatListGeometry` and `ChatListHeightCache`: prefix sums with zero-height items,
/// short-chat bottom alignment, self-sizing anchor compensation, batch-update anchoring, width scaling and far jumps.
final class ChatListGeometryTests: XCTestCase {
    private func makeGeo(
        width: CGFloat = 390,
        height: CGFloat = 700,
        topInset: CGFloat = 80,
        items: [String],
        heights: [CGFloat]
    ) -> ChatListGeometry<String> {
        var g = ChatListGeometry<String>(boundsWidth: width, boundsHeight: height, topInset: topInset)
        g.setItems(items, heights: heights)
        return g
    }

    func testPrefixSumsSkipSpacingForZeroHeightItems() {
        let g = makeGeo(height: 100, topInset: 0, items: ["z0", "a", "z1", "b", "z2"], heights: [0, 40, 0, 50, 0])
        // visibleHeight = 100 - 24 = 76; rawContentHeight = 40 + 14 + 50 = 104 => shortPad = 0.
        XCTAssertEqual(g.shortPad, 0)
        XCTAssertEqual(g.rawContentHeight, 104)
        XCTAssertEqual(g.frame(at: 0).minY, 0)
        XCTAssertEqual(g.frame(at: 1).minY, 0)
        XCTAssertEqual(g.frame(at: 2).minY, 40)
        XCTAssertEqual(g.frame(at: 3).minY, 54)
        XCTAssertEqual(g.frame(at: 4).minY, 104)
    }

    func testShortChatBottomAlignmentAndReadableWidth() {
        // iPad width (1024) caps column to Readable.width (820).
        let g = makeGeo(width: 1024, height: 700, topInset: 60, items: ["a", "b"], heights: [40, 60])
        XCTAssertEqual(g.columnWidth, Readable.width)
        XCTAssertEqual(g.itemX, (1024 - Readable.width) / 2 + 16)
        XCTAssertEqual(g.itemWidth, Readable.width - 32)
        // top = 72, bottom = 12 => visibleH = 616; raw = 40 + 14 + 60 = 114 => shortPad = 502.
        XCTAssertEqual(g.visibleHeight, 616)
        XCTAssertEqual(g.shortPad, 502)
        XCTAssertEqual(g.frame(at: 0).minY, 502)
        XCTAssertEqual(g.frame(at: 1).minY, 556)
        // Bottom-aligned short chat sits at minY == maxY == -top.
        XCTAssertEqual(g.minY, -72)
        XCTAssertEqual(g.maxY, -72)
        XCTAssertTrue(g.atBottom(offsetY: g.maxY))
    }

    func testMaxYAndAtBottomWithInsets() {
        let g = makeGeo(height: 500, topInset: 100, items: ["a", "b", "c", "d"], heights: [200, 200, 200, 200])
        // raw = 800 + 3*14 = 842; top = 112, bottom = 12; maxY = 842 + 12 - 500 = 354.
        XCTAssertEqual(g.minY, -112)
        XCTAssertEqual(g.maxY, 354)
        XCTAssertTrue(g.atBottom(offsetY: 354))
        XCTAssertTrue(g.atBottom(offsetY: 351)) // within bottomSlack (4)
        XCTAssertFalse(g.atBottom(offsetY: 340))
    }

    func testSelfSizingFollowPinsBottom() {
        var g = makeGeo(height: 400, topInset: 50, items: ["a", "b", "c", "stream"], heights: [200, 200, 200, 0])
        let startOffset = g.maxY
        // Stream grows from 0 to 30: adds both height (30) and spacing (14) = +44.
        let adj = g.updateHeight(at: 3, to: 30, mode: .follow, currentOffsetY: startOffset)
        XCTAssertEqual(adj.contentSizeDelta, 44)
        XCTAssertEqual(adj.offsetDelta, 44)
        XCTAssertEqual(startOffset + adj.offsetDelta, g.maxY)
        XCTAssertTrue(g.atBottom(offsetY: startOffset + adj.offsetDelta))
    }

    func testSelfSizingHoldShiftsOnlyForRowsAboveAnchor() {
        var g = makeGeo(height: 400, topInset: 50, items: ["r0", "r1", "r2", "r3", "r4"], heights: [200, 200, 200, 200, 200])
        let offsetY: CGFloat = 300
        let anchorBefore = g.frameY(at: 2) - offsetY

        // Row 0 above anchor grows by 80 -> offset shifts by +80 so row 2 stays at the same screenY.
        let adjAbove = g.updateHeight(at: 0, to: 280, mode: .hold("r2"), currentOffsetY: offsetY)
        XCTAssertEqual(adjAbove.contentSizeDelta, 80)
        XCTAssertEqual(adjAbove.offsetDelta, 80)
        let nextOffset = offsetY + adjAbove.offsetDelta
        XCTAssertEqual(g.frameY(at: 2) - nextOffset, anchorBefore)

        // Anchor row itself grows by 50 -> nothing above moves; offsetDelta == 0.
        let adjSelf = g.updateHeight(at: 2, to: 250, mode: .hold("r2"), currentOffsetY: nextOffset)
        XCTAssertEqual(adjSelf.contentSizeDelta, 50)
        XCTAssertEqual(adjSelf.offsetDelta, 0)
        XCTAssertEqual(g.frameY(at: 2) - nextOffset, anchorBefore)

        // Row below anchor grows by 100 -> offsetDelta == 0.
        let adjBelow = g.updateHeight(at: 4, to: 300, mode: .hold("r2"), currentOffsetY: nextOffset)
        XCTAssertEqual(adjBelow.contentSizeDelta, 100)
        XCTAssertEqual(adjBelow.offsetDelta, 0)
        XCTAssertEqual(g.frameY(at: 2) - nextOffset, anchorBefore)
    }

    func testHoldRowEnteringAtTopGrowsUpwardWithoutMovingRowsInView() {
        // Scrolling up: r1 just came into view at the top (its top is above the visible band) and is the hold
        // anchor (first visible). Measured only now, it is 120 pt taller than its estimate. The rows in view must
        // not move; before, everything below it jumped down by 120 pt on each row that came in.
        var g = makeGeo(height: 400, topInset: 50, items: ["r0", "r1", "r2", "r3", "r4"], heights: [200, 200, 200, 200, 200])
        let offsetY = g.frameY(at: 1) + 100 - g.top   // r1's top is 100 pt above the visible band
        let r2Before = g.frameY(at: 2) - offsetY
        let adj = g.updateHeight(at: 1, to: 320, mode: .hold("r1"), currentOffsetY: offsetY)
        XCTAssertEqual(adj.contentSizeDelta, 120)
        XCTAssertEqual(adj.offsetDelta, 120)
        XCTAssertEqual(g.frameY(at: 2) - (offsetY + adj.offsetDelta), r2Before)

        // A zero-height row (the stream) that appears above the view adds its spacing too.
        var z = makeGeo(height: 400, topInset: 50, items: ["z", "r1", "r2", "r3"], heights: [0, 200, 200, 200])
        let zOffset: CGFloat = 150   // below maxY (240), so no clamp
        let zR2 = z.frameY(at: 2) - zOffset
        let zAdj = z.updateHeight(at: 0, to: 30, mode: .hold("r2"), currentOffsetY: zOffset)
        XCTAssertEqual(z.frameY(at: 2) - (zOffset + zAdj.offsetDelta), zR2)
    }

    func testMeasuredRowPartlyInViewKeepsItsTop() {
        // r1 is measured and partly in view at the top (the person taps a fold in it open): it grows downward,
        // its top stays where it is on screen.
        var g = makeGeo(height: 400, topInset: 50, items: ["r0", "r1", "r2", "r3"], heights: [200, 200, 200, 200])
        g.setItems(["r0", "r1", "r2", "r3"], heights: [200, 200, 200, 200], measured: [true, true, true, true])
        let offsetY = g.frameY(at: 1) + 50 - g.top   // r1's top 50 pt above the view, 150 pt of it in view
        let r1Before = g.frameY(at: 1) - offsetY
        let adj = g.updateHeight(at: 1, to: 300, mode: .hold("r1"), currentOffsetY: offsetY)
        XCTAssertEqual(adj.offsetDelta, 0)
        XCTAssertEqual(g.frameY(at: 1) - (offsetY + adj.offsetDelta), r1Before)

        // The same row wholly above the view: its growth goes upward.
        let above = g.frameY(at: 2) + 10 - g.top
        let r2Before = g.frameY(at: 2) - above
        let adj2 = g.updateHeight(at: 1, to: 350, mode: .hold("r2"), currentOffsetY: above)
        XCTAssertEqual(adj2.offsetDelta, 50)
        XCTAssertEqual(g.frameY(at: 2) - (above + adj2.offsetDelta), r2Before)
    }

    func testWhileDraggingRowPartlyInViewAtTopChangesUpward() {
        // The same measured r1, partly in view at the top, changes size while the finger is down: the rows under the
        // finger stay put, r1's bottom stays where it is and its top moves.
        var g = makeGeo(height: 400, topInset: 50, items: ["r0", "r1", "r2", "r3"], heights: [200, 200, 200, 200])
        g.setItems(["r0", "r1", "r2", "r3"], heights: [200, 200, 200, 200], measured: [true, true, true, true])
        let offsetY = g.frameY(at: 1) + 50 - g.top
        let r2Before = g.frameY(at: 2) - offsetY
        let adj = g.updateHeight(at: 1, to: 316, mode: .hold("r1"), currentOffsetY: offsetY, interacting: true)
        XCTAssertEqual(adj.offsetDelta, 116)
        XCTAssertEqual(g.frameY(at: 2) - (offsetY + adj.offsetDelta), r2Before)
        let back = g.updateHeight(at: 1, to: 200, mode: .hold("r1"), currentOffsetY: offsetY + adj.offsetDelta, interacting: true)
        XCTAssertEqual(back.offsetDelta, -116)
        XCTAssertEqual(g.frameY(at: 2) - (offsetY + adj.offsetDelta + back.offsetDelta), r2Before)
    }

    func testInteractingNeverClampsOrJumps() {
        var g = makeGeo(height: 400, topInset: 50, items: ["a", "b", "c", "stream"], heights: [200, 200, 200, 0])
        // Bouncing 40 pt past the bottom while the stream grows: the bounce stays, the bottom follows by the growth.
        let bounceY = g.maxY + 40
        let adj = g.updateHeight(at: 3, to: 30, mode: .follow, currentOffsetY: bounceY, interacting: true)
        XCTAssertEqual(adj.offsetDelta, 44)
        XCTAssertEqual(bounceY + adj.offsetDelta - g.maxY, 40)
        // Idle, the same change pins the bottom.
        let idle = g.updateHeight(at: 3, to: 60, mode: .follow, currentOffsetY: bounceY + adj.offsetDelta)
        XCTAssertEqual(bounceY + adj.offsetDelta + idle.offsetDelta, g.maxY)

        // Pulled 30 pt past the top while reading: a row far below changing size leaves the pull alone.
        let pullY = g.minY - 30
        let hold = g.updateHeight(at: 2, to: 260, mode: .hold("a"), currentOffsetY: pullY, interacting: true)
        XCTAssertEqual(hold.offsetDelta, 0)
        let holdIdle = g.updateHeight(at: 2, to: 280, mode: .hold("a"), currentOffsetY: pullY)
        XCTAssertEqual(pullY + holdIdle.offsetDelta, g.minY)

        // A batch apply in follow while gliding shifts by the bottom's move only.
        let oldMax = g.maxY
        g.setItems(["a", "b", "c", "d", "stream"], heights: [200, 200, 280, 100, 60])
        let y = g.targetOffsetY(for: .follow, proposedY: oldMax - 120, interacting: true, oldMaxY: oldMax)
        XCTAssertEqual(y, oldMax - 120 + (g.maxY - oldMax))
        XCTAssertEqual(g.targetOffsetY(for: .follow, proposedY: oldMax - 120), g.maxY)
    }

    func testBatchUpdateTargetOffsetForFollowHoldPrependAndFallback() {
        var g = makeGeo(height: 400, topInset: 50, items: ["r1", "r2", "r3", "r4"], heights: [200, 200, 200, 200])

        // 1. Append in follow -> stays at new maxY.
        let capFollow = g.captureAnchor(mode: .follow, offsetY: g.maxY)
        g.setItems(["r1", "r2", "r3", "r4", "r5"], heights: [200, 200, 200, 200, 150])
        XCTAssertEqual(g.targetOffsetY(for: capFollow, proposedY: 0), g.maxY)

        // 2. Append in hold -> anchor stays at same screenY.
        let holdOffset: CGFloat = 250
        let screenY = g.frameY(at: 1) - holdOffset
        let capHold = g.captureAnchor(mode: .hold("r2"), offsetY: holdOffset)
        g.setItems(["r1", "r2", "r3", "r4", "r5", "r6"], heights: [200, 200, 200, 200, 150, 180])
        let afterAppend = g.targetOffsetY(for: capHold, proposedY: holdOffset)
        XCTAssertEqual(g.frameY(at: 1) - afterAppend, screenY)

        // 3. Prepend in hold -> offset shifts down so r2 keeps the exact same screenY.
        let capPrepend = g.captureAnchor(mode: .hold("r2"), offsetY: afterAppend)
        g.setItems(["p0", "r1", "r2", "r3", "r4", "r5", "r6"], heights: [120, 200, 200, 200, 200, 150, 180])
        let afterPrepend = g.targetOffsetY(for: capPrepend, proposedY: afterAppend)
        XCTAssertEqual(afterPrepend - afterAppend, 134) // 120 + 14 spacing
        XCTAssertEqual(g.frameY(at: g.index(of: "r2")!) - afterPrepend, screenY)

        // 4. Anchor deleted -> falls back to next surviving id ("r3").
        let capDeleted = g.captureAnchor(mode: .hold("r2"), offsetY: afterPrepend)
        g.setItems(["p0", "r1", "r3", "r4", "r5", "r6"], heights: [120, 200, 200, 200, 150, 180])
        let afterDelete = g.targetOffsetY(for: capDeleted, proposedY: afterPrepend)
        XCTAssertEqual(g.frameY(at: g.index(of: "r3")!) - afterDelete, screenY)
    }

    func testFarJumpPinnedAnchorAcrossThreeMeasurementPasses() {
        let ids = (0 ..< 20).map { "r\($0)" }
        let estimated = Array(repeating: CGFloat(60), count: 20)
        var g = makeGeo(height: 400, topInset: 60, items: ids, heights: estimated)

        let targetIndex = 5
        let wantedScreenY = g.screenY(forItemAt: targetIndex, alignment: .center)
        var offsetY = g.targetOffsetY(forItemAt: targetIndex, alignment: .center)
        let mode: ChatListAnchorMode<String> = .pinned(id: "r5", screenY: wantedScreenY)

        // Pass 1..3: rows above and around the target reveal real heights; pinned mode keeps r5 at wantedScreenY.
        for (idx, realH) in [(3, CGFloat(140)), (4, CGFloat(180)), (5, CGFloat(90))] {
            let adj = g.updateHeight(at: idx, to: realH, mode: mode, currentOffsetY: offsetY)
            offsetY += adj.offsetDelta
            XCTAssertEqual(g.frameY(at: targetIndex) - offsetY, wantedScreenY, accuracy: 0.5)
        }
    }

    func testBinarySearchIndicesAndFirstVisible() {
        let ids = (0 ..< 10).map { "r\($0)" }
        let g = makeGeo(height: 300, topInset: 50, items: ids, heights: Array(repeating: 100, count: 10))
        // Each item occupies 100 + 14 = 114 pt: r0 [0,100], r1 [114,214], r2 [228,328], r3 [342,442]...
        let range = g.indices(in: CGRect(x: 0, y: 120, width: 390, height: 220)) // [120, 340]
        XCTAssertEqual(range, 1 ..< 3)

        // visibleTop = offsetY + 62; offsetY = 170 => visibleTop = 232 (inside r2 [228, 328]).
        XCTAssertEqual(g.firstVisibleIndex(offsetY: 170), 2)
    }

    func testHeightCacheExactWidthScaleAndStale() {
        var cache = ChatListHeightCache<String>()
        cache.store("r1", height: 100, width: 358, sizeCategory: .large, localeId: "en")

        // Exact hit at same width, Dynamic Type and locale.
        XCTAssertEqual(cache.lookup("r1", width: 358, sizeCategory: .large, localeId: "en"), .init(height: 100, exact: true))
        XCTAssertTrue(cache.isMeasured("r1", width: 358, sizeCategory: .large, localeId: "en"))

        // Width doubles (rotation / iPad) -> scaled estimate ~50, not exact.
        let wide = cache.lookup("r1", width: 716, sizeCategory: .large, localeId: "en")
        XCTAssertEqual(wide?.exact, false)
        XCTAssertEqual(wide?.height ?? 0, 50, accuracy: 0.5)

        // Dynamic Type change -> not exact, keeps previous height as estimate.
        let larger = cache.lookup("r1", width: 358, sizeCategory: .accessibilityLarge, localeId: "en")
        XCTAssertEqual(larger, .init(height: 100, exact: false))

        // Marking stale keeps estimate until re-measured.
        cache.markStale(["r1"])
        XCTAssertEqual(cache.lookup("r1", width: 358, sizeCategory: .large, localeId: "en"), .init(height: 100, exact: false))
    }

    @MainActor
    func testPreferredAttributesImmediatelyUpdateLayoutFramesWithoutPrepare() {
        let layout = ChatListLayout()
        let cv = UICollectionView(frame: CGRect(x: 0, y: 0, width: 390, height: 800), collectionViewLayout: layout)
        layout.updateContainer(boundsSize: cv.bounds.size, topInset: 0)
        layout.setItems([AnyHashable("a"), AnyHashable("b"), AnyHashable("c")], heights: [48, 48, 48])
        layout.prepare()

        let ip1 = IndexPath(item: 1, section: 0)
        let orig = layout.layoutAttributesForItem(at: ip1)!
        let pref = orig.copy() as! UICollectionViewLayoutAttributes
        pref.size.height = 120

        XCTAssertTrue(layout.shouldInvalidateLayout(forPreferredLayoutAttributes: pref, withOriginalAttributes: orig))
        _ = layout.invalidationContext(forPreferredLayoutAttributes: pref, withOriginalAttributes: orig)

        // Immediately (without prepare()), item 1 has its new height and item 2 is shifted below it with no overlap,
        // and a second check with the same preferred height converges (returns false).
        let updated1 = layout.layoutAttributesForItem(at: ip1)!
        let updated2 = layout.layoutAttributesForItem(at: IndexPath(item: 2, section: 0))!
        XCTAssertEqual(updated1.frame.height, 120, accuracy: 0.5)
        XCTAssertEqual(updated2.frame.minY, updated1.frame.maxY + layout.geometry.spacing, accuracy: 0.5)
        XCTAssertFalse(layout.shouldInvalidateLayout(forPreferredLayoutAttributes: pref, withOriginalAttributes: updated1))
    }

    @MainActor
    func testBurstSelfSizingCapsSyncDepthAndFlushesInOneBatch() {
        let layout = ChatListLayout()
        let cv = UICollectionView(frame: CGRect(x: 0, y: 0, width: 390, height: 800), collectionViewLayout: layout)
        layout.updateContainer(boundsSize: cv.bounds.size, topInset: 0)
        let ids = (0 ..< 10).map { AnyHashable("r\($0)") }
        layout.setItems(ids, heights: Array(repeating: 48, count: 10))
        layout.prepare()

        layout.beginLayoutPass()
        var syncCount = 0
        for i in 0 ..< 10 {
            let ip = IndexPath(item: i, section: 0)
            let orig = layout.layoutAttributesForItem(at: ip)!
            let pref = orig.copy() as! UICollectionViewLayoutAttributes
            pref.size.height = CGFloat(80 + i * 10)
            if layout.shouldInvalidateLayout(forPreferredLayoutAttributes: pref, withOriginalAttributes: orig) {
                syncCount += 1
                _ = layout.invalidationContext(forPreferredLayoutAttributes: pref, withOriginalAttributes: orig)
            }
        }
        layout.endLayoutPass()

        XCTAssertEqual(syncCount, 2, "at most 2 synchronous self-sizing invalidations per layout pass")
        layout.flushPendingHeights()

        for i in 0 ..< 10 {
            let attrs = layout.layoutAttributesForItem(at: IndexPath(item: i, section: 0))!
            XCTAssertEqual(attrs.frame.height, CGFloat(80 + i * 10), accuracy: 0.5)
            if i > 0 {
                let prev = layout.layoutAttributesForItem(at: IndexPath(item: i - 1, section: 0))!
                XCTAssertEqual(attrs.frame.minY, prev.frame.maxY + layout.geometry.spacing, accuracy: 0.5)
            }
        }
    }
}
