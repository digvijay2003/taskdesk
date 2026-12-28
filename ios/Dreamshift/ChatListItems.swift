import SwiftUI

/// Hidden switch controlling whether newly opened chats use the virtualized `UICollectionView` (`ChatList`)
/// or the legacy SwiftUI `VStack`. Read once per opened chat (in `ChatModel.init`), never flipped mid-chat.
/// Launch argument `-chatListLazy 1|0` overrides `defaultOn` through `UserDefaults`'s `NSArgumentDomain`.
enum ChatListMode {
    /// On for TestFlight builds (`sandboxReceipt`) again since its rows no longer change size under the bars while
    /// they scroll (#5719; `ChatListTests` T10: every drag moves the text with the finger, as in the stack list).
    /// App Store builds keep the legacy VStack until it is checked on a device.
    static var defaultOn: Bool {
        Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt"
    }

    static var lazy: Bool {
        if let v = UserDefaults.standard.object(forKey: "chatListLazy") {
            if let b = v as? Bool { return b }
            if let n = v as? NSNumber { return n.boolValue }
            if let s = v as? String {
                switch s.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
                case "1", "true", "yes", "on": return true
                case "0", "false", "no", "off": return false
                default: break
                }
            }
        }
        return defaultOn
    }

    static var label: String { lazy ? "lazy" : "stack" }
}

/// Ordered items rendered in the virtualized chat list.
enum ChatListItem: Hashable {
    case skeleton
    case loadFailed
    case row(String)
    /// Always present; 0 pt when `AgentText.shown` is empty so spacing collapses automatically.
    case stream
    case working
    case limit
    case resume
    case replyArchive
    /// Open dock card (or its folded `DockLine`) keyed by card id; hosted in one persistent `UIHostingController`.
    case card(String)

    var isTail: Bool {
        switch self {
        case .working, .limit, .resume, .replyArchive, .skeleton, .loadFailed: return true
        default: return false
        }
    }
}

/// Pure helpers that build the ordered, deduplicated item list and compute which row items changed.
enum ChatListItems {
    /// Builds the ordered item list matching the VStack order and drops duplicate row ids (keeping the last
    /// occurrence) so `UICollectionViewDiffableDataSource` can never crash on duplicate identifiers.
    static func make(
        rows: [ChatRow],
        showSkeleton: Bool,
        showLoadFailed: Bool,
        working: Bool,
        limit: Bool,
        resume: Bool,
        replyArchive: Bool,
        cardId: String?,
        onDuplicate: ((String) -> Void)? = nil
    ) -> [ChatListItem] {
        var out: [ChatListItem] = []
        out.reserveCapacity(rows.count + 6)
        if showSkeleton { out.append(.skeleton) }
        if showLoadFailed { out.append(.loadFailed) }

        // Keep the last occurrence of any duplicate row id (diffable data source traps on duplicates).
        var lastIndex: [String: Int] = [:]
        lastIndex.reserveCapacity(rows.count)
        for (i, r) in rows.enumerated() {
            if lastIndex[r.id] != nil {
                if let onDuplicate {
                    onDuplicate(r.id)
                } else {
                    #if DEBUG
                    assertionFailure("Duplicate ChatRow id in ChatListItems: \(r.id)")
                    #else
                    ErrorLog.add("chatList duplicate row id: \(r.id)")
                    #endif
                }
            }
            lastIndex[r.id] = i
        }
        for (i, r) in rows.enumerated() where lastIndex[r.id] == i {
            out.append(.row(r.id))
        }

        out.append(.stream)
        if working { out.append(.working) }
        if limit { out.append(.limit) }
        if resume { out.append(.resume) }
        if replyArchive { out.append(.replyArchive) }
        if let cardId, !cardId.isEmpty { out.append(.card(cardId)) }
        return out
    }

    /// Returns only the `.row` items whose `ChatRow` or `ChatRowInputs` changed between updates.
    static func changedRows(
        in items: [ChatListItem],
        oldRows: [String: ChatRow],
        newRows: [String: ChatRow],
        oldInputs: [String: ChatRowInputs],
        newInputs: [String: ChatRowInputs]
    ) -> [ChatListItem] {
        var changed: [ChatListItem] = []
        for item in items {
            guard case let .row(id) = item else { continue }
            if oldRows[id] != newRows[id] || oldInputs[id] != newInputs[id] {
                changed.append(item)
            }
        }
        return changed
    }
}

/// Environment values that `UIHostingConfiguration` and child `UIHostingController`s do not inherit from the
/// SwiftUI parent of a `UIViewControllerRepresentable`. Re-applied on every cell and on the persistent card host.
struct ChatCellEnvironment {
    let store: Store
    let openURL: OpenURLAction
    let locale: Locale
    let openChatMedia: (([String], Int) -> Void)?
    let animateLocally: Bool

    init(
        store: Store,
        openURL: OpenURLAction,
        locale: Locale,
        openChatMedia: (([String], Int) -> Void)?,
        animateLocally: Bool = false
    ) {
        self.store = store
        self.openURL = openURL
        self.locale = locale
        self.openChatMedia = openChatMedia
        self.animateLocally = animateLocally
    }
}

/// Wrapper view that re-injects `ChatCellEnvironment` at the root of every hosted cell and persistent card host.
struct ChatCellRoot<Content: View>: View {
    let env: ChatCellEnvironment
    /// A list row (not the card): never animates a change it gets from outside. A reused cell shows another row,
    /// and a change of the chat's screen state (leaving the bottom, the card in sight) can come inside an animated
    /// transaction; either way the row would slide to its new height while on screen and move the rows under the
    /// finger. Rows in the list do not animate locally anyway (`animateLocally` is off there).
    var still = false
    @ViewBuilder let content: () -> Content

    var body: some View {
        content()
            .transaction { if still { $0.animation = nil } }
            .frame(maxWidth: .infinity, alignment: .leading)
            .environmentObject(env.store)
            .environment(\.openURL, env.openURL)
            .environment(\.locale, env.locale)
            .environment(\.openChatMedia, env.openChatMedia)
            .environment(\.chatRowAnimatesLocally, env.animateLocally)
            .tint(Palette.ink)
            .fixedSize(horizontal: false, vertical: true)
            // The list runs under the status bar and the top bar: a cell there would get the part of it under them
            // as safe area and pad its row by it (up to the bars' height), so the row grew at the top of the screen
            // and shrank step by step while it slid down, moving every row under the finger.
            .ignoresSafeArea()
    }
}

/// One-shot programmatic scroll request consumed by `ChatListController` by `id`.
struct ChatScrollRequest: Equatable {
    enum Kind: Equatable {
        case bottom(animated: Bool)
        case top
        case item(id: String, alignment: ChatListJumpAlignment, animated: Bool)
        case cardTop(id: String, animated: Bool)
    }

    let id = UUID()
    let kind: Kind
}
