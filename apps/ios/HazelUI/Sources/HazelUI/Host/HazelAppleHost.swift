import SwiftUI
import Tessera

/// Native SwiftUI control mappings for Hazel's `HostComponent.Service` controls
/// (`HazelAppleElements`: `appleToggle`, `appleSheet`, `appleMenu`, `appleDatePicker`),
/// registered directly onto `Tessera.TesseraHost` via `host.register(...)`.
public enum HazelAppleHost {
    /// Registers all native SwiftUI Hazel controls on `host` and returns `host` for chaining.
    @MainActor
    @discardableResult
    public static func register(on host: TesseraHost) -> TesseraHost {
        host
            .register("appleToggle") { ctx in
                AppleToggleView(ctx: ctx)
            }
            .register("appleSheet") { ctx in
                AppleSheetView(ctx: ctx)
            }
            .register("appleMenu") { ctx in
                AppleMenuView(ctx: ctx)
            }
            .register("appleDatePicker") { ctx in
                AppleDatePickerView(ctx: ctx)
            }
    }
}

private struct AppleToggleView: View {
    let ctx: TesseraNodeContext

    var body: some View {
        let isOn = Binding<Bool>(
            get: { ctx.bool("checked") },
            set: { next in ctx.emit("change", ["checked": next]) }
        )
        SwiftUI.Toggle(ctx.string("label"), isOn: isOn)
            .disabled(ctx.isDisabled)
            .modifier(ctx.styleModifier)
    }
}

private struct AppleSheetView: View {
    let ctx: TesseraNodeContext

    var body: some View {
        let presented = Binding<Bool>(
            get: { ctx.bool("open") },
            set: { next in
                if !next, !ctx.bool("persistent") {
                    ctx.emit("dismiss", [:])
                }
            }
        )
        Color.clear
            .frame(width: 0, height: 0)
            .sheet(isPresented: presented) {
                VStack(alignment: .leading, spacing: ctx.space("3") ?? 12) {
                    let title = ctx.string("title")
                    if !title.isEmpty {
                        HStack {
                            SwiftUI.Text(title).font(.headline)
                            Spacer()
                            if !ctx.bool("persistent") {
                                SwiftUI.Button("Close") { ctx.emit("dismiss", [:]) }
                            }
                        }
                    }
                    ctx.children
                    if ctx.hasSlot("footer") {
                        Divider()
                        ctx.slot("footer")
                    }
                }
                .padding(ctx.space("4") ?? 16)
                .interactiveDismissDisabled(ctx.bool("persistent"))
                .modifier(ctx.styleModifier)
            }
    }
}

private struct AppleMenuView: View {
    let ctx: TesseraNodeContext

    private struct Entry: Identifiable {
        let id: String
        let label: String
        let destructive: Bool
        let disabled: Bool
    }

    private var entries: [Entry] {
        guard let raw = ctx.value("entries")?.arrayValue else { return [] }
        return raw.compactMap { item -> Entry? in
            guard let obj = item.objectValue,
                  let id = obj["id"]?.stringValue,
                  let label = obj["label"]?.stringValue else { return nil }
            return Entry(
                id: id,
                label: label,
                destructive: obj["destructive"]?.boolValue ?? false,
                disabled: obj["disabled"]?.boolValue ?? false
            )
        }
    }

    var body: some View {
        SwiftUI.Menu(ctx.string("label")) {
            ForEach(entries) { entry in
                SwiftUI.Button(role: entry.destructive ? .destructive : nil) {
                    ctx.emit("select", ["id": entry.id])
                } label: {
                    SwiftUI.Text(entry.label)
                }
                .disabled(ctx.isDisabled || entry.disabled)
            }
        }
        .disabled(ctx.isDisabled)
        .modifier(ctx.styleModifier)
    }
}

private struct AppleDatePickerView: View {
    let ctx: TesseraNodeContext

    private static let formatter: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private func parseDate(_ raw: String) -> Date? {
        guard !raw.isEmpty else { return nil }
        return Self.formatter.date(from: raw)
    }

    var body: some View {
        let selection = Binding<Date>(
            get: { parseDate(ctx.string("value")) ?? Date() },
            set: { next in ctx.emit("change", ["value": Self.formatter.string(from: next)]) }
        )
        let minDate = parseDate(ctx.string("min"))
        let maxDate = parseDate(ctx.string("max"))
        Group {
            if let minDate, let maxDate {
                SwiftUI.DatePicker(ctx.string("label"), selection: selection, in: minDate...maxDate, displayedComponents: .date)
            } else if let minDate {
                SwiftUI.DatePicker(ctx.string("label"), selection: selection, in: minDate..., displayedComponents: .date)
            } else if let maxDate {
                SwiftUI.DatePicker(ctx.string("label"), selection: selection, in: ...maxDate, displayedComponents: .date)
            } else {
                SwiftUI.DatePicker(ctx.string("label"), selection: selection, displayedComponents: .date)
            }
        }
        .disabled(ctx.isDisabled)
        .modifier(ctx.styleModifier)
    }
}
