import SwiftUI

/// Debug builds: what went wrong under the screen, which the log alone hides. A refused batch (and
/// whether the tree recovered) and the last uncaught JS exception; a tap hides what is shown until
/// something new happens. Draws nothing in release builds.
public struct TreeDiagnostics: View {
    let host: TreeHost
    /// What was showing when it was hidden: the reports and how many of each there had been.
    @State private var dismissed: [String] = []

    public init(host: TreeHost) { self.host = host }

    public var body: some View {
        #if DEBUG
        let lines = self.lines
        let shown = lines + ["\(host.refusals) \(host.exceptions) \(host.recovery)"]
        if !lines.isEmpty, shown != dismissed {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(lines, id: \.self) { line in
                    Text(verbatim: line).lineLimit(3)
                }
            }
            .font(.caption.monospaced())
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(10)
            .background(host.recovery == .recovered ? Color.orange : Color.red, in: .rect(cornerRadius: 10))
            .padding(.horizontal, 12)
            .onTapGesture { dismissed = shown }
            .accessibilityAddTraits(.isButton)
            .accessibilityHint("Hides this report")
        }
        #endif
    }

    private var lines: [String] {
        var out: [String] = []
        if let error = host.lastError {
            let state = switch host.recovery {
            case .none: "refused"
            case .asked: "refused, resyncing"
            case .recovered: "refused, recovered"
            case .failed: "refused, not recovered"
            }
            out.append("Tree \(state): \(error)")
        }
        if let exception = host.lastException { out.append("JS: \(exception)") }
        return out
    }
}
