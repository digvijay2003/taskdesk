import UIKit

/// How the chat list anchors its scroll position when heights or items change.
enum ChatListAnchorMode<ID: Hashable>: Equatable {
    /// At the newest message: every growth or insert keeps the bottom pinned.
    case follow
    /// Reading older messages or the open card: only rows above `id` shift the scroll offset.
    case hold(ID)
    /// Far-jump settling: keep `id` at `screenY` (= frame.minY − contentOffset.y) across measurement passes.
    case pinned(id: ID, screenY: CGFloat)
}

/// Snapshot of the anchor captured before a diffable batch apply so `targetContentOffset` keeps the view still.
enum ChatListCapturedAnchor<ID: Hashable>: Equatable {
    case follow
    /// `screenY` is `frame.minY - contentOffset.y`; `fallbacks` are the next few ids in case `id` was removed.
    case hold(id: ID, screenY: CGFloat, fallbacks: [ID])
}

/// Where a programmatic jump lands the target item in the visible chat area.
enum ChatListJumpAlignment: Equatable {
    /// Item's top sits `gap` points below the top inset (cards, `-demoScrollTop`).
    case top(gap: CGFloat = 12)
    /// Item's vertical midpoint sits at the midpoint of the visible area (quotes, find hits).
    case center
}

/// Pure, UIKit-free geometry for the virtualized chat list: single-column prefix sums with zero-height items taking
/// no space or spacing, short-chat bottom alignment, self-sizing offset adjustments, batch-update anchoring and
/// binary-search visibility queries. Tested directly in `ChatListGeometryTests`.
struct ChatListGeometry<ID: Hashable> {
    struct HeightAdjustment: Equatable {
        var contentSizeDelta: CGFloat
        var offsetDelta: CGFloat
    }

    var boundsWidth: CGFloat
    var boundsHeight: CGFloat
    /// Safe area + top bars above the list (navigation bar, topic bar, tabs, find bar).
    var topInset: CGFloat
    var verticalPadding: CGFloat
    var horizontalPadding: CGFloat
    var maxReadableWidth: CGFloat
    var spacing: CGFloat

    private(set) var items: [ID] = []
    private(set) var heights: [CGFloat] = []
    /// Raw top y of each item before `shortPad`. Non-decreasing; `offsets[i] + heights[i]` is also non-decreasing.
    private var offsets: [CGFloat] = []
    /// Whether each height came from a real measurement (else an estimate the next measurement corrects).
    private(set) var measured: [Bool] = []
    private var indexById: [ID: Int] = [:]
    /// Height of all non-zero items plus spacing between consecutive non-zero items, before `shortPad`.
    private(set) var rawContentHeight: CGFloat = 0

    init(
        boundsWidth: CGFloat = 0,
        boundsHeight: CGFloat = 0,
        topInset: CGFloat = 0,
        verticalPadding: CGFloat = 12,
        horizontalPadding: CGFloat = 16,
        maxReadableWidth: CGFloat = Readable.width,
        spacing: CGFloat = 14
    ) {
        self.boundsWidth = boundsWidth
        self.boundsHeight = boundsHeight
        self.topInset = topInset
        self.verticalPadding = verticalPadding
        self.horizontalPadding = horizontalPadding
        self.maxReadableWidth = maxReadableWidth
        self.spacing = spacing
    }

    var top: CGFloat { topInset + verticalPadding }
    /// More room under the newest row than above the oldest (the app's list sets it to `spacing + 1`): the old stack
    /// list has its row spacing and a 1 pt end marker there, so the newest row rests at the same height above the
    /// reply box in both lists.
    var bottomGap: CGFloat = 0
    var bottom: CGFloat { verticalPadding + bottomGap }
    var columnWidth: CGFloat { min(boundsWidth, maxReadableWidth) }
    var itemX: CGFloat { (boundsWidth - columnWidth) / 2 + horizontalPadding }
    var itemWidth: CGFloat { max(0, columnWidth - 2 * horizontalPadding) }
    var visibleHeight: CGFloat { max(0, boundsHeight - top - bottom) }

    /// Shifts a short chat down so its newest row rests above the composer, matching `.defaultScrollAnchor(.bottom)`.
    var shortPad: CGFloat { max(0, visibleHeight - rawContentHeight) }
    var contentHeight: CGFloat { rawContentHeight + shortPad }

    var minY: CGFloat { -top }
    var maxY: CGFloat { max(minY, contentHeight + bottom - boundsHeight) }

    func clamp(_ y: CGFloat) -> CGFloat { min(max(y, minY), maxY) }

    func index(of id: ID) -> Int? { indexById[id] }

    func height(at index: Int) -> CGFloat { heights[index] }

    func frameY(at index: Int) -> CGFloat { shortPad + offsets[index] }

    func frame(at index: Int) -> CGRect {
        CGRect(x: itemX, y: shortPad + offsets[index], width: itemWidth, height: heights[index])
    }

    /// Replaces the ordered item list and their initial (cached or estimated) heights in O(n).
    mutating func setItems(_ newItems: [ID], heights newHeights: [CGFloat], measured newMeasured: [Bool]? = nil) {
        precondition(newItems.count == newHeights.count)
        items = newItems
        heights = newHeights.map { max(0, $0) }
        measured = newMeasured.flatMap { $0.count == newItems.count ? $0 : nil }
            ?? Array(repeating: false, count: newItems.count)
        indexById = Dictionary(newItems.enumerated().map { ($0.element, $0.offset) }, uniquingKeysWith: { _, last in last })
        offsets = Array(repeating: 0, count: newItems.count)
        rebuildOffsets(from: 0)
    }

    /// Recomputes prefix sums from `start` onward. Zero-height items (empty stream, hidden tail) take neither height
    /// nor spacing, so spacing is placed only between two non-zero items.
    private mutating func rebuildOffsets(from start: Int) {
        let count = heights.count
        guard count > 0 else { rawContentHeight = 0; return }
        let begin = max(0, min(start, count))
        var cursor: CGFloat = begin > 0 ? offsets[begin - 1] + heights[begin - 1] : 0
        // Heights are >= 0, so cursor > 0 iff at least one item before `begin` had non-zero height.
        var hasNonZeroBefore = cursor > 0
        for i in begin ..< count {
            let h = heights[i]
            if h > 0 {
                if hasNonZeroBefore { cursor += spacing }
                offsets[i] = cursor
                cursor += h
                hasNonZeroBefore = true
            } else {
                offsets[i] = cursor
            }
        }
        rawContentHeight = cursor
    }

    /// Updates one item's measured height and returns the content-size and offset adjustments that keep the active
    /// anchor still (`.follow` pins the bottom; `.hold` shifts only when the anchor moved; `.pinned` keeps `screenY`).
    /// `interacting` (the person's finger is down or the list still glides): never clamp and never jump to an
    /// absolute place, only shift by what changed, so a drag, a fling and the bounce at either end go on undisturbed.
    @discardableResult
    mutating func updateHeight(
        at index: Int,
        to rawHeight: CGFloat,
        mode: ChatListAnchorMode<ID>,
        currentOffsetY: CGFloat,
        interacting: Bool = false
    ) -> HeightAdjustment {
        guard index >= 0, index < heights.count else {
            return HeightAdjustment(contentSizeDelta: 0, offsetDelta: 0)
        }
        let oldContentHeight = contentHeight
        let oldRawHeight = rawContentHeight
        let oldMaxY = maxY
        // A row whose top is above the visible band never pushes the rows in view: its change goes upward, off
        // screen. That is a row wholly above the view, one measured for the first time (it comes into view at
        // the top while the person scrolls up, with its estimate), or any such row while the finger is down or the
        // list glides (nobody taps a fold open then; the rows under the finger must stay under it). Idle, a measured
        // row the person sees part of (a fold they tap open, the card they read) keeps its top still instead.
        let visibleTop = currentOffsetY + top
        let rowTop = frameY(at: index)
        let wasMeasured = index < measured.count ? measured[index] : true
        let startsAboveView = rowTop < visibleTop - 0.5
            && (interacting || !wasMeasured || rowTop + heights[index] <= visibleTop + 0.5)
        if index < measured.count { measured[index] = true }
        let oldAnchorY: CGFloat?
        if case let .hold(anchorId) = mode, let ai = indexById[anchorId] {
            oldAnchorY = frameY(at: ai)
        } else {
            oldAnchorY = nil
        }

        heights[index] = max(0, rawHeight)
        rebuildOffsets(from: index)

        let newContentHeight = contentHeight
        let lo = minY, hi = maxY
        let place: (CGFloat) -> CGFloat = { interacting ? $0 : min(max($0, lo), hi) }
        let afterY: CGFloat
        switch mode {
        case .follow:
            afterY = interacting ? currentOffsetY + (maxY - oldMaxY) : maxY
        case let .hold(anchorId):
            if startsAboveView {
                afterY = place(currentOffsetY + (rawContentHeight - oldRawHeight))
            } else if let oldY = oldAnchorY, let ai = indexById[anchorId] {
                let shift = frameY(at: ai) - oldY
                afterY = place(currentOffsetY + shift)
            } else {
                afterY = place(currentOffsetY)
            }
        case let .pinned(anchorId, screenY):
            if let ai = indexById[anchorId] {
                afterY = clamp(frameY(at: ai) - screenY)
            } else {
                afterY = clamp(currentOffsetY)
            }
        }
        return HeightAdjustment(contentSizeDelta: newContentHeight - oldContentHeight, offsetDelta: afterY - currentOffsetY)
    }

    /// Captures the anchor before a snapshot apply so `targetOffsetY(for:proposedY:)` keeps the view still across
    /// inserts, deletes or prepends.
    func captureAnchor(mode: ChatListAnchorMode<ID>, offsetY: CGFloat, fallbackCount: Int = 3) -> ChatListCapturedAnchor<ID> {
        switch mode {
        case .follow:
            return .follow
        case let .hold(id):
            if let ai = indexById[id] {
                return .hold(id: id, screenY: frameY(at: ai) - offsetY, fallbacks: fallbacks(after: ai, count: fallbackCount))
            }
            if let first = firstVisibleIndex(offsetY: offsetY) {
                return .hold(id: items[first], screenY: frameY(at: first) - offsetY, fallbacks: fallbacks(after: first, count: fallbackCount))
            }
            return .follow
        case let .pinned(id, screenY):
            if let ai = indexById[id] {
                return .hold(id: id, screenY: screenY, fallbacks: fallbacks(after: ai, count: fallbackCount))
            }
            return .hold(id: id, screenY: screenY, fallbacks: [])
        }
    }

    private func fallbacks(after index: Int, count: Int) -> [ID] {
        guard count > 0, index + 1 < items.count else { return [] }
        let end = min(items.count, index + 1 + count)
        return Array(items[(index + 1) ..< end])
    }

    /// Content offset after a snapshot apply to keep `captured` in place. `interacting` (finger down, gliding or
    /// bouncing): no clamp, and `.follow` shifts by how far the bottom moved (`oldMaxY`) instead of jumping to it.
    func targetOffsetY(
        for captured: ChatListCapturedAnchor<ID>,
        proposedY: CGFloat,
        interacting: Bool = false,
        oldMaxY: CGFloat? = nil
    ) -> CGFloat {
        let place: (CGFloat) -> CGFloat = { [lo = minY, hi = maxY] in interacting ? $0 : min(max($0, lo), hi) }
        switch captured {
        case .follow:
            if interacting, let oldMaxY { return proposedY + (maxY - oldMaxY) }
            return maxY
        case let .hold(id, screenY, fallbacks):
            let match = indexById[id] ?? fallbacks.lazy.compactMap { indexById[$0] }.first
            guard let ai = match else { return place(proposedY) }
            return place(frameY(at: ai) - screenY)
        }
    }

    /// Matches `ChatScroll.atBottom` (`web/chatscroll.cases.json`) so follow/hold transitions stay identical across apps.
    func atBottom(offsetY: CGFloat) -> Bool {
        ChatScroll.atBottom(
            scrollHeight: contentHeight + top + bottom,
            scrollTop: offsetY + top,
            clientHeight: boundsHeight
        )
    }

    /// Binary search for the first non-zero item with any part inside the visible band `[offsetY + top, offsetY + boundsHeight - bottom]`.
    func firstVisibleIndex(offsetY: CGFloat) -> Int? {
        guard !items.isEmpty else { return nil }
        let visibleTop = offsetY + top
        let visibleBottom = offsetY + boundsHeight - bottom
        let pad = shortPad
        var lo = 0, hi = items.count
        while lo < hi {
            let mid = (lo + hi) >> 1
            if pad + offsets[mid] + heights[mid] <= visibleTop {
                lo = mid + 1
            } else {
                hi = mid
            }
        }
        var i = lo
        while i < items.count {
            let y = pad + offsets[i]
            if y >= visibleBottom { return nil }
            if heights[i] > 0 { return i }
            i += 1
        }
        return nil
    }

    /// Binary search for all item indices intersecting `rect` vertically (O(log n)).
    func indices(in rect: CGRect) -> Range<Int> {
        let count = items.count
        guard count > 0, rect.height >= 0 else { return 0 ..< 0 }
        let pad = shortPad

        // First index with maxY >= rect.minY.
        var lo = 0, hi = count
        while lo < hi {
            let mid = (lo + hi) >> 1
            if pad + offsets[mid] + heights[mid] < rect.minY {
                lo = mid + 1
            } else {
                hi = mid
            }
        }
        let lower = lo

        // First index with minY > rect.maxY.
        lo = lower
        hi = count
        while lo < hi {
            let mid = (lo + hi) >> 1
            if pad + offsets[mid] <= rect.maxY {
                lo = mid + 1
            } else {
                hi = mid
            }
        }
        return lower ..< lo
    }

    /// Desired `screenY` (= frame.minY − offsetY) when jumping to `index` with `alignment`.
    func screenY(forItemAt index: Int, alignment: ChatListJumpAlignment) -> CGFloat {
        switch alignment {
        case let .top(gap):
            return top + gap
        case .center:
            return top + max(0, (visibleHeight - heights[index]) / 2)
        }
    }

    /// Target content offset for jumping to `index` with `alignment`.
    func targetOffsetY(forItemAt index: Int, alignment: ChatListJumpAlignment) -> CGFloat {
        clamp(frameY(at: index) - screenY(forItemAt: index, alignment: alignment))
    }
}

/// Measured row heights for the life of one open chat, keyed by item id. Width, Dynamic Type or locale changes mark
/// entries stale so they still supply a scaled estimate until each cell measures again.
struct ChatListHeightCache<ID: Hashable> {
    struct Entry: Equatable {
        var height: CGFloat
        var width: CGFloat
        var sizeCategory: UIContentSizeCategory
        var localeId: String
        var stale: Bool
    }

    struct Lookup: Equatable {
        var height: CGFloat
        var exact: Bool
    }

    private var entries: [ID: Entry] = [:]

    var count: Int { entries.count }

    mutating func store(_ id: ID, height: CGFloat, width: CGFloat, sizeCategory: UIContentSizeCategory, localeId: String) {
        entries[id] = Entry(height: max(0, height), width: width, sizeCategory: sizeCategory, localeId: localeId, stale: false)
    }

    func lookup(_ id: ID, width: CGFloat, sizeCategory: UIContentSizeCategory, localeId: String) -> Lookup? {
        guard let e = entries[id] else { return nil }
        let sameWidth = abs(e.width - width) < 0.5
        if !e.stale, sameWidth, e.sizeCategory == sizeCategory, e.localeId == localeId {
            return Lookup(height: e.height, exact: true)
        }
        if !sameWidth, e.height > 0, e.width > 0, width > 0 {
            let scaled = min(4000, max(20, e.height * (e.width / width)))
            return Lookup(height: scaled, exact: false)
        }
        return Lookup(height: e.height, exact: false)
    }

    func isMeasured(_ id: ID, width: CGFloat, sizeCategory: UIContentSizeCategory, localeId: String) -> Bool {
        lookup(id, width: width, sizeCategory: sizeCategory, localeId: localeId)?.exact == true
    }

    mutating func markStale(_ ids: some Sequence<ID>) {
        for id in ids where entries[id] != nil {
            entries[id]?.stale = true
        }
    }

    mutating func markAllStale() {
        for id in entries.keys {
            entries[id]?.stale = true
        }
    }
}

/// Initial height estimate for rows not yet measured. Good estimates keep the scroll indicator and far jumps calm;
/// exact positioning comes from `ChatListGeometry` self-sizing adjustments. Pure, tested.
enum ChatListEstimate {
    nonisolated static let toolsHeight: CGFloat = 28
    nonisolated static let foldedCardHeight: CGFloat = 56
    nonisolated static let noteHeight: CGFloat = 24
    nonisolated static let defaultMediaHeight: CGFloat = 200
    nonisolated static let minMediaHeight: CGFloat = 80
    nonisolated static let maxMediaHeight: CGFloat = 480

    /// Estimated height for a `ChatRow` at `itemWidth`. `aspect` returns `width / height` for cached images.
    nonisolated static func height(
        for row: ChatRow,
        itemWidth: CGFloat,
        aspect: (String) -> CGFloat? = MediaCache.aspect
    ) -> CGFloat {
        switch row {
        case .tools, .turn, .fileOverlaps:
            return toolsHeight
        case let .event(e):
            return eventHeight(e, itemWidth: itemWidth, aspect: aspect)
        }
    }

    nonisolated private static func eventHeight(
        _ e: ChatEvent,
        itemWidth: CGFloat,
        aspect: (String) -> CGFloat?
    ) -> CGFloat {
        switch e.kind {
        case "tool":
            return toolsHeight
        case "note", "activity", "compact", "status":
            return noteHeight
        case "ask", "done", "stack":
            return foldedCardHeight
        default:
            let w = max(80, itemWidth)
            let text = e.text ?? e.summary ?? ""
            let chars = CGFloat(text.count)
            let explicitLines = CGFloat(text.split(separator: "\n", omittingEmptySubsequences: false).count)
            let wrappedLines = ceil(max(1, chars * 7.6 / w))
            let lines = max(wrappedLines, explicitLines)
            var h = lines * 22 + 20
            if let media = e.media, !media.isEmpty {
                for path in media {
                    if let a = aspect(path), a > 0 {
                        h += min(maxMediaHeight, max(minMediaHeight, w / a))
                    } else {
                        h += defaultMediaHeight
                    }
                }
            }
            return h
        }
    }
}

/// Custom single-column `UICollectionViewLayout` backed by `ChatListGeometry`. Keeps the bottom pinned in `.follow`
/// and holds the anchor row still in `.hold` across self-sizing, batch updates and bounds changes.
@MainActor
final class ChatListLayout: UICollectionViewLayout {
    private(set) var geometry: ChatListGeometry<AnyHashable> = {
        var g = ChatListGeometry<AnyHashable>()
        g.bottomGap = g.spacing + 1
        return g
    }()
    var anchorMode: ChatListAnchorMode<AnyHashable> = .follow
    private var capturedAnchor: ChatListCapturedAnchor<AnyHashable>?
    private var capturedMaxY: CGFloat?
    private var lastBoundsSize: CGSize = .zero

    /// Caps synchronous preferred-attribute invalidations per layout pass so iOS 26's `_updateVisibleCellsNow:`
    /// recursion guard cannot trap during a fast fling across many unmeasured rows.
    private static let maxSyncSelfSizingPerPass = 2
    private var layoutPassDepth = 0
    private var syncSelfSizingCount = 0
    private var pendingHeights: [Int: CGFloat] = [:]
    private var pendingFlushScheduled = false

    /// Called whenever a cell reports a new self-sized height, so the controller updates its height cache.
    var onMeasured: ((AnyHashable, CGFloat) -> Void)?

    #if DEBUG
    /// DEBUG: the last height changes ("index:old>new offset change", "f" when it came while the finger was down
    /// or the list glided), for the UI tests' logs (ChatListController.debugState).
    var heightLog: [String] = []
    #endif

    /// Applies a row's new height to the geometry and returns the content size and offset change.
    private func applyHeight(_ height: CGFloat, at index: Int, offsetY: CGFloat) -> ChatListGeometry<AnyHashable>.HeightAdjustment {
        #if DEBUG
        let old = geometry.height(at: index)
        #endif
        let adj = geometry.updateHeight(at: index, to: height, mode: anchorMode, currentOffsetY: offsetY, interacting: interacting)
        #if DEBUG
        let item = geometry.items[index]
        let name = (item.base as? ChatListItem).map { if case let .row(id) = $0 { return id } else { return "\($0)" } } ?? "\(item)"
        heightLog.append(String(format: "%d/%@:%.0f>%.0f%@%.0f%@", index, name, old, height, adj.offsetDelta < 0 ? "" : "+", adj.offsetDelta, interacting ? "f" : ""))
        if heightLog.count > 12 { heightLog.removeFirst(heightLog.count - 12) }
        #endif
        return adj
    }

    func beginLayoutPass() {
        layoutPassDepth += 1
        if layoutPassDepth == 1 {
            syncSelfSizingCount = 0
        }
    }

    var hasPendingHeights: Bool { !pendingHeights.isEmpty }

    func endLayoutPass() {
        layoutPassDepth = max(0, layoutPassDepth - 1)
        if layoutPassDepth == 0, !pendingHeights.isEmpty {
            schedulePendingFlush()
        }
    }

    func setItems(_ ids: [AnyHashable], heights: [CGFloat], measured: [Bool]? = nil) {
        pendingHeights.removeAll()
        geometry.setItems(ids, heights: heights, measured: measured)
        invalidateLayout()
    }

    /// The person's finger is down or the list still glides (momentum, bounce).
    var interacting: Bool {
        guard let cv = collectionView else { return false }
        return cv.isTracking || cv.isDragging || cv.isDecelerating
    }

    func updateContainer(boundsSize: CGSize, topInset: CGFloat) {
        let changed = abs(geometry.boundsWidth - boundsSize.width) > 0.5
            || abs(geometry.boundsHeight - boundsSize.height) > 0.5
            || abs(geometry.topInset - topInset) > 0.5
        geometry.boundsWidth = boundsSize.width
        geometry.boundsHeight = boundsSize.height
        geometry.topInset = topInset
        if changed { invalidateLayout() }
    }

    func captureAnchor(mode: ChatListAnchorMode<AnyHashable>) {
        guard let cv = collectionView else { return }
        capturedAnchor = geometry.captureAnchor(mode: mode, offsetY: cv.contentOffset.y)
        capturedMaxY = geometry.maxY
    }

    func clearCapturedAnchor() {
        capturedAnchor = nil
    }

    /// Consumes any anchor not already applied by UIKit's `targetContentOffset` during a non-animated apply.
    func consumeCapturedAnchor() -> ChatListCapturedAnchor<AnyHashable>? {
        defer { capturedAnchor = nil }
        return capturedAnchor
    }

    /// Visible + nearby index paths (plus `index`) that must be repositioned when an item's height changes.
    private func affectedIndexPaths(in cv: UICollectionView, changed index: Int, shortPadChanged: Bool) -> [IndexPath] {
        let cvCount = cv.numberOfSections > 0 ? cv.numberOfItems(inSection: 0) : 0
        let count = min(geometry.items.count, cvCount)
        guard count > 0 else { return [] }
        var set = Set<IndexPath>(cv.indexPathsForVisibleItems.filter { $0.section == 0 && $0.item >= 0 && $0.item < count })
        let expanded = cv.bounds.insetBy(dx: 0, dy: -max(cv.bounds.height, 400))
        let range = geometry.indices(in: expanded)
        let upper = min(range.upperBound, count)
        let start = shortPadChanged ? range.lowerBound : max(range.lowerBound, index)
        if start < upper {
            for i in start ..< upper {
                set.insert(IndexPath(item: i, section: 0))
            }
        }
        if index >= 0 && index < count {
            set.insert(IndexPath(item: index, section: 0))
        }
        return Array(set)
    }

    /// Sets an explicit height (used by the persistent card host whose `preferredContentSize` changed) and adjusts
    /// content size and offset in one layout invalidation so deceleration is not interrupted.
    func setExplicitHeight(_ height: CGFloat, forItemAt index: Int) {
        guard let cv = collectionView, index >= 0, index < geometry.heights.count else { return }
        guard abs(geometry.height(at: index) - height) > 0.5 else { return }
        let oldShortPad = geometry.shortPad
        let adj = applyHeight(height, at: index, offsetY: cv.contentOffset.y)
        let ctx = UICollectionViewLayoutInvalidationContext()
        let affected = affectedIndexPaths(in: cv, changed: index, shortPadChanged: abs(geometry.shortPad - oldShortPad) > 0.5)
        if !affected.isEmpty { ctx.invalidateItems(at: affected) }
        ctx.contentSizeAdjustment = CGSize(width: 0, height: adj.contentSizeDelta)
        ctx.contentOffsetAdjustment = CGPoint(x: 0, y: adj.offsetDelta)
        invalidateLayout(with: ctx)
    }

    override func prepare() {
        super.prepare()
        if let cv = collectionView {
            geometry.boundsWidth = cv.bounds.width
            geometry.boundsHeight = cv.bounds.height
            lastBoundsSize = cv.bounds.size
        }
    }

    override var collectionViewContentSize: CGSize {
        CGSize(width: geometry.boundsWidth, height: geometry.contentHeight)
    }

    override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
        let range = geometry.indices(in: rect)
        guard !range.isEmpty else { return [] }
        var out: [UICollectionViewLayoutAttributes] = []
        out.reserveCapacity(range.count)
        for i in range {
            let a = UICollectionViewLayoutAttributes(forCellWith: IndexPath(item: i, section: 0))
            a.frame = geometry.frame(at: i)
            out.append(a)
        }
        return out
    }

    override func layoutAttributesForItem(at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
        guard indexPath.section == 0, indexPath.item >= 0, indexPath.item < geometry.items.count else { return nil }
        let a = UICollectionViewLayoutAttributes(forCellWith: indexPath)
        a.frame = geometry.frame(at: indexPath.item)
        return a
    }

    override func shouldInvalidateLayout(forBoundsChange newBounds: CGRect) -> Bool {
        abs(newBounds.size.width - lastBoundsSize.width) > 0.5
            || abs(newBounds.size.height - lastBoundsSize.height) > 0.5
    }

    override func shouldInvalidateLayout(
        forPreferredLayoutAttributes preferredAttributes: UICollectionViewLayoutAttributes,
        withOriginalAttributes originalAttributes: UICollectionViewLayoutAttributes
    ) -> Bool {
        let i = preferredAttributes.indexPath.item
        guard preferredAttributes.indexPath.section == 0, i >= 0, i < geometry.heights.count else { return false }
        let newHeight = max(0, preferredAttributes.size.height)
        guard abs(newHeight - geometry.height(at: i)) > 0.5 else { return false }
        if syncSelfSizingCount >= Self.maxSyncSelfSizingPerPass {
            pendingHeights[i] = newHeight
            schedulePendingFlush()
            return false
        }
        syncSelfSizingCount += 1
        return true
    }

    private func schedulePendingFlush() {
        guard !pendingFlushScheduled else { return }
        pendingFlushScheduled = true
        DispatchQueue.main.async { [weak self] in
            self?.flushPendingHeights()
        }
    }

    /// Applies any self-sized heights deferred during a high-velocity fling in one batched layout invalidation.
    func flushPendingHeights() {
        pendingFlushScheduled = false
        guard !pendingHeights.isEmpty, let cv = collectionView else {
            pendingHeights.removeAll()
            return
        }
        let batch = pendingHeights
        pendingHeights.removeAll()

        let oldShortPad = geometry.shortPad
        let baseOffsetY = cv.contentOffset.y
        var totalSizeDelta: CGFloat = 0
        var totalOffsetDelta: CGFloat = 0
        var minChanged = Int.max

        for i in batch.keys.sorted() {
            guard i >= 0, i < geometry.heights.count, let h = batch[i] else { continue }
            guard abs(h - geometry.height(at: i)) > 0.5 else { continue }
            let adj = applyHeight(h, at: i, offsetY: baseOffsetY + totalOffsetDelta)
            totalSizeDelta += adj.contentSizeDelta
            totalOffsetDelta += adj.offsetDelta
            minChanged = min(minChanged, i)
            onMeasured?(geometry.items[i], h)
        }
        guard minChanged != Int.max else { return }
        let ctx = UICollectionViewLayoutInvalidationContext()
        let affected = affectedIndexPaths(
            in: cv,
            changed: minChanged,
            shortPadChanged: abs(geometry.shortPad - oldShortPad) > 0.5
        )
        if !affected.isEmpty { ctx.invalidateItems(at: affected) }
        ctx.contentSizeAdjustment = CGSize(width: 0, height: totalSizeDelta)
        ctx.contentOffsetAdjustment = CGPoint(x: 0, y: totalOffsetDelta)
        invalidateLayout(with: ctx)
    }

    override func invalidationContext(
        forPreferredLayoutAttributes preferredAttributes: UICollectionViewLayoutAttributes,
        withOriginalAttributes originalAttributes: UICollectionViewLayoutAttributes
    ) -> UICollectionViewLayoutInvalidationContext {
        let ctx = super.invalidationContext(
            forPreferredLayoutAttributes: preferredAttributes,
            withOriginalAttributes: originalAttributes
        )
        guard let cv = collectionView else { return ctx }
        let i = preferredAttributes.indexPath.item
        guard i >= 0, i < geometry.items.count else { return ctx }
        let oldShortPad = geometry.shortPad
        let newHeight = max(0, preferredAttributes.size.height)
        let adj = applyHeight(newHeight, at: i, offsetY: cv.contentOffset.y)
        onMeasured?(geometry.items[i], newHeight)
        let affected = affectedIndexPaths(in: cv, changed: i, shortPadChanged: abs(geometry.shortPad - oldShortPad) > 0.5)
        if !affected.isEmpty { ctx.invalidateItems(at: affected) }
        ctx.contentSizeAdjustment = CGSize(width: 0, height: adj.contentSizeDelta)
        ctx.contentOffsetAdjustment = CGPoint(x: 0, y: adj.offsetDelta)
        return ctx
    }

    override func targetContentOffset(forProposedContentOffset proposedContentOffset: CGPoint) -> CGPoint {
        guard let captured = capturedAnchor else { return proposedContentOffset }
        capturedAnchor = nil
        let y = geometry.targetOffsetY(
            for: captured,
            proposedY: interacting ? (collectionView?.contentOffset.y ?? proposedContentOffset.y) : proposedContentOffset.y,
            interacting: interacting,
            oldMaxY: capturedMaxY
        )
        return CGPoint(x: 0, y: y)
    }
}
