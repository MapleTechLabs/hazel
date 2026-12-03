import SwiftUI
import UIKit
import WidgetKit

// The home screen and lock screen widget: the unread count and the latest unread messages, drawn
// from the App Group's inbox (`Shared/WidgetInbox.swift`). It runs no JavaScript and makes no network
// request: the notification service and the app write the inbox and ask for a redraw. A tap on a
// message opens its channel (`hazelchat:///<org>/chat/<channel>`, `AppLinks`); anywhere else opens
// the app.

@main
struct HazelWidgets: WidgetBundle {
    var body: some Widget { UnreadWidget() }
}

struct UnreadEntry: TimelineEntry {
    let date: Date
    let inbox: WidgetInbox
}

struct UnreadProvider: TimelineProvider {
    func placeholder(in _: Context) -> UnreadEntry { UnreadEntry(date: .now, inbox: .example) }

    func getSnapshot(in context: Context, completion: @escaping (UnreadEntry) -> Void) {
        let inbox = WidgetInbox.read()
        // The gallery shows what the widget looks like with messages in it.
        completion(UnreadEntry(date: .now, inbox: context.isPreview && inbox.items.isEmpty ? .example : inbox))
    }

    func getTimeline(in _: Context, completion: @escaping (Timeline<UnreadEntry>) -> Void) {
        // The writers ask for a redraw on every change; the refresh only moves the "5m" ages along.
        let entry = UnreadEntry(date: .now, inbox: WidgetInbox.read())
        completion(Timeline(entries: [entry], policy: .after(.now.addingTimeInterval(15 * 60))))
    }
}

struct UnreadWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetInbox.kind, provider: UnreadProvider()) { entry in
            UnreadView(entry: entry).containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Unread")
        .description("Mentions and direct messages you haven't read.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular])
    }
}

// MARK: views

/// The brand's purple (`#6938EF`), lighter in dark mode.
private let accent = Color(UIColor { $0.userInterfaceStyle == .dark
    ? UIColor(red: 0.62, green: 0.52, blue: 1, alpha: 1)
    : UIColor(red: 0.41, green: 0.22, blue: 0.94, alpha: 1) })

struct UnreadView: View {
    let entry: UnreadEntry
    @Environment(\.widgetFamily) private var family

    private var inbox: WidgetInbox { entry.inbox }

    var body: some View {
        switch family {
        case .accessoryCircular: circular
        case .accessoryRectangular: rectangular
        case .systemSmall: small
        case .systemLarge: list(rows: 5)
        default: list(rows: 3)
        }
    }

    // Lock screen

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: 0) {
                Text(verbatim: "\(inbox.count)").font(.title2.weight(.semibold)).monospacedDigit()
                Text("unread").font(.system(size: 9)).textCase(.uppercase)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(countLabel).font(.headline).widgetAccentable()
            if let item = inbox.items.first {
                Text(item.title).font(.caption).lineLimit(1).privacySensitive()
                Text(item.body).font(.caption).foregroundStyle(.secondary).lineLimit(1).privacySensitive()
            } else {
                Text(nothingShown).font(.caption).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .widgetURL(inbox.items.first.map(link))
    }

    // Home screen

    private var small: some View {
        VStack(alignment: .leading, spacing: 6) {
            header
            Spacer(minLength: 0)
            if let item = inbox.items.first {
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.title).font(.footnote.weight(.semibold)).lineLimit(1)
                    Text(item.body).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                }
                .privacySensitive()
            } else {
                caughtUp
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        // The small widget is one tap target: the latest message, else the app.
        .widgetURL(inbox.items.first.map(link))
    }

    private func list(rows: Int) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            header
            if inbox.items.isEmpty {
                Spacer(minLength: 0)
                caughtUp
                Spacer(minLength: 0)
            } else {
                ForEach(inbox.items.prefix(rows)) { item in
                    Link(destination: link(item)) { ItemRow(item: item, now: entry.date) }
                }
                Spacer(minLength: 0)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(verbatim: "\(inbox.count)")
                .font(.title2.weight(.semibold)).monospacedDigit()
                .foregroundStyle(inbox.count > 0 ? accent : .secondary)
                .contentTransition(.numericText())
            Text("unread").font(.subheadline).foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(countLabel)
    }

    /// No message to show: all read, or unread ones from before the app kept them (only pushes and
    /// the app fill the list).
    private var caughtUp: some View {
        Label(nothingShown, systemImage: inbox.count == 0 ? "checkmark.circle" : "tray")
            .font(.footnote).foregroundStyle(.secondary)
    }

    private var nothingShown: LocalizedStringKey {
        inbox.count == 0 ? "You're all caught up" : "Open Hazel to read them"
    }

    private var countLabel: String {
        inbox.count == 0 ? "No unread" : inbox.count == 1 ? "1 unread" : "\(inbox.count) unread"
    }

    private func link(_ item: WidgetInbox.Item) -> URL {
        guard let path = item.path, let url = URL(string: "hazelchat://" + path) else {
            return URL(string: "hazelchat:///")!
        }
        return url
    }
}

/// One message: the sender's picture, who and where, the text and how long ago.
struct ItemRow: View {
    let item: WidgetInbox.Item
    let now: Date

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            // Who wrote it is as private as what they wrote.
            Avatar(item: item).frame(width: 28, height: 28).privacySensitive()
            VStack(alignment: .leading, spacing: 1) {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text(item.title).font(.footnote.weight(.semibold)).lineLimit(1)
                    Spacer(minLength: 4)
                    Text(age).font(.caption2).foregroundStyle(.secondary).monospacedDigit()
                }
                Text(item.body).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
            }
            .privacySensitive()
        }
        .accessibilityElement(children: .combine)
    }

    private var age: String {
        let seconds = max(0, now.timeIntervalSince(item.at))
        switch seconds {
        case ..<60: return "now"
        case ..<3600: return "\(Int(seconds / 60))m"
        case ..<86400: return "\(Int(seconds / 3600))h"
        default: return "\(Int(seconds / 86400))d"
        }
    }
}

/// The sender's picture the notification service saved, else their initial.
struct Avatar: View {
    let item: WidgetInbox.Item

    var body: some View {
        if let id = item.senderId, let file = WidgetInbox.picture(of: id), let image = UIImage(contentsOfFile: file.path) {
            Image(uiImage: image).resizable().scaledToFill().clipShape(.rect(cornerRadius: 7))
        } else {
            RoundedRectangle(cornerRadius: 7).fill(accent.opacity(0.16))
                .overlay(Text(String(item.title.prefix(1))).font(.footnote.weight(.semibold)).foregroundStyle(accent))
        }
    }
}

extension WidgetInbox {
    /// What the widget gallery shows.
    static let example = WidgetInbox(count: 4, items: [
        Item(id: "1", channelId: "c1", path: nil, title: "Grace Hopper", body: "Looks great, two small wording tweaks and it's good to go.",
             senderId: nil, conversation: "#general", at: .now.addingTimeInterval(-120)),
        Item(id: "2", channelId: "c2", path: nil, title: "Ada Lovelace", body: "Can you review the release notes?",
             senderId: nil, conversation: nil, at: .now.addingTimeInterval(-1800)),
        Item(id: "3", channelId: "c3", path: nil, title: "Alan Turing in #engineering", body: "@you the benchmarks are in.",
             senderId: nil, conversation: "#engineering", at: .now.addingTimeInterval(-7200)),
    ])
}
