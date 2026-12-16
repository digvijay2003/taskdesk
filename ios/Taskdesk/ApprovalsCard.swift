import SwiftUI

extension PendingApproval {
    var chatID: String? {
        switch self {
        case .connector(let g, _): return g.taskId
        case .login(let g, _): return g.taskId
        case .sms(let r): return r.taskId
        case .mac(let g): return g.taskId
        }
    }

    var isChange: Bool {
        if case .login(let g, _) = self { return g.kind == "change" }
        return false
    }

    @MainActor var cardTitle: String {
        switch self {
        case .mac: return tr("Your computer")
        case .connector: return tr("Protected account?")
        case .sms(let r): return tr("SMS code for {site}?", ["site": r.site])
        case .login(let g, _):
            let sites = g.sites.joined(separator: ", ")
            switch g.kind {
            case "change": return tr("Change in 1Password?")
            case "card": return tr("Pay on {sites}?", ["sites": sites])
            case "secret": return tr("Use {sites}?", ["sites": sites])
            default: return tr("Login for {sites}?", ["sites": sites])
            }
        }
    }
}

/// Show the popup's pending requests, including those put off with Later. Only a denial
/// can bypass the popup. Approval always shows the full request and asks for proof there.
struct ApprovalsCard: View {
    let taskId: String
    @ObservedObject private var center = ApprovalCenter.shared
    @State private var denying: String?
    @State private var failure: (id: String, text: String)?

    var body: some View {
        VStack(spacing: 8) {
            ForEach(center.items.filter { $0.chatID == taskId }) { item in
                let face = ApprovalFace.of(item)
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text(item.cardTitle).font(.subheadline.weight(.semibold))
                        Spacer()
                        Button(role: .destructive) {
                            denying = item.id
                            failure = nil
                            Task {
                                defer { denying = nil }
                                if let message = await center.denyFromCard(item) { failure = (item.id, message) }
                            }
                        } label: {
                            Image(systemName: "xmark").frame(width: 44, height: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(tr("Deny"))
                        .busy(denying == item.id)
                    }
                    Text([item.isChange ? face.headline : nil, face.reason]
                        .compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(.secondary).lineLimit(3)
                    if let failure, failure.id == item.id {
                        Text(failure.text).font(.caption).foregroundStyle(.red)
                    }
                    Button {
                        Task { await center.show(item.id) }
                    } label: {
                        Label(item.isSMS ? tr("Enter the SMS code") : tr("Approve with {biometry}", ["biometry": Biometry.name]), systemImage: item.isSMS ? "message" : "faceid").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(InkButtonStyle())
                }
                .disabled(denying != nil)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 14).fill(Color(.secondarySystemBackground)))
            }
        }
        .task(id: taskId) {
            while !Task.isCancelled {
                await center.refresh(olderThan: 3)
                try? await Task.sleep(for: .seconds(4))
            }
        }
    }
}
