import Foundation
import os
#if canImport(WidgetKit)
import WidgetKit
#endif

/// What the home screen widget shows, kept in the App Group's container: the unread count and the
/// latest unread notifications. No JavaScript reads or writes it. Three writers:
///
/// - **The notification service** (`NotificationService/`) adds each push as it arrives, with the
///   sender's picture, and takes the push's badge as the count: the widget is fresh while the app is
///   closed.
/// - **The app's script** (`script/widget.ts`, `__native.shell.widget.sync`) says which notifications
///   were read lately and how many are unread, while it runs: read ones leave the widget. It names
///   read ones, not unread ones, so a stale cache at launch never drops a push that came meanwhile.
/// - **The app's push actions** (`PushCenter`) take a channel's items out when it is read from a push,
///   and sign-out empties it and marks it signed out: the service then keeps no pushes until the next
///   sign-in, so another account's messages never reach the home screen.
///
/// Each write replaces the file whole (atomic) under a file lock, then asks WidgetKit to draw the
/// widget again. The app writes on `queue`, in order and off the main thread.
struct WidgetInbox: Codable, Equatable {
    static let kind = "HazelUnread"
    static let log = Logger(subsystem: "sh.hazel.app", category: "widget")
    /// The most items kept: the large widget shows five.
    static let limit = 8
    /// How long an item stays when the app never says it was read (a deleted message's).
    static let maxAge: TimeInterval = 14 * 24 * 3600
    /// The app's writes, one after another.
    static let queue = DispatchQueue(label: "sh.hazel.widget-inbox", qos: .utility)

    struct Item: Codable, Equatable, Identifiable {
        /// The notification's id (`hazel.notificationId`), or the push request's.
        let id: String
        let channelId: String
        /// `/<org>/chat/<channel>`: a tap on the item opens it.
        let path: String?
        let title: String
        let body: String
        let senderId: String?
        /// The channel's name for a group (`#general`); none for a DM.
        let conversation: String?
        let at: Date
    }

    var count: Int
    var items: [Item]
    /// Set by sign-out, cleared by the next sync from a signed-in app.
    var signedOut: Bool?

    static let empty = WidgetInbox(count: 0, items: [])
    static let signedOutInbox = WidgetInbox(count: 0, items: [], signedOut: true)

    // MARK: the store

    /// The App Group named in the bundle's Info.plist (`HazelAppGroup`, set by `project.yml`).
    static var container: URL? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "HazelAppGroup") as? String, !group.isEmpty
        else { return nil }
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    }

    private static var file: URL? { container?.appendingPathComponent("widget-inbox.json") }
    private static var pictures: URL? { container?.appendingPathComponent("widget-pictures") }

    /// A sender's square picture, saved by the notification service.
    static func picture(of senderId: String) -> URL? {
        pictures?.appendingPathComponent("\(senderId).png")
    }

    /// The inbox as last written; empty when there is none or it does not read.
    static func read() -> WidgetInbox {
        guard let file, let data = try? Data(contentsOf: file) else { return .empty }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        return (try? decoder.decode(WidgetInbox.self, from: data)) ?? .empty
    }

    /// The app's write: on `queue`, after any before it.
    static func write(_ change: @escaping @Sendable (inout WidgetInbox) -> Void) {
        queue.async { update(change) }
    }

    /// Reads, changes and writes the inbox under a file lock (the app and the service run apart), then
    /// asks for a redraw when it changed. The lock is waited for at most two seconds: a writer that
    /// never lets go must not hold up a push (the service has 30 seconds in all).
    static func update(_ change: (inout WidgetInbox) -> Void) {
        guard let file else {
            log.error("[widget] no App Group container: the inbox is not kept")
            return
        }
        let changed: Bool = {
            let lock = file.deletingLastPathComponent().appendingPathComponent("widget-inbox.lock")
            let descriptor = open(lock.path, O_CREAT | O_RDWR, 0o644)
            var locked = false
            if descriptor >= 0 {
                for _ in 0 ..< 40 {
                    if flock(descriptor, LOCK_EX | LOCK_NB) == 0 { locked = true; break }
                    usleep(50_000)
                }
            }
            defer {
                if locked { flock(descriptor, LOCK_UN) }
                if descriptor >= 0 { close(descriptor) }
            }
            if !locked { log.error("[widget] the inbox is locked: written without the lock") }
            let before = read()
            var next = before
            change(&next)
            let oldest = Date().addingTimeInterval(-maxAge)
            next.items = Array(next.items.filter { $0.at > oldest }.sorted { $0.at > $1.at }.prefix(limit))
            next.count = max(0, next.count)
            guard next != before else { return false }
            let encoder = JSONEncoder()
            encoder.dateEncodingStrategy = .millisecondsSince1970
            do {
                try encoder.encode(next).write(to: file, options: .atomic)
            } catch {
                log.error("[widget] write failed: \(error.localizedDescription, privacy: .public)")
                return false
            }
            return true
        }()
        if changed { reload() }
    }

    /// Signed out: nothing of the account stays, and pushes are not kept until the next sign-in.
    static func signOut() {
        write { $0 = .signedOutInbox }
        queue.async {
            if let pictures { try? FileManager.default.removeItem(at: pictures) }
        }
    }

    /// Asks WidgetKit to draw the widget again (it decides when).
    static func reload() {
        #if canImport(WidgetKit)
        WidgetCenter.shared.reloadTimelines(ofKind: kind)
        #endif
    }

    // MARK: changes

    /// A push arrived: its item goes first (a repeat of the same notification replaces it), and its
    /// badge is the count.
    mutating func received(_ item: Item, badge: Int?) {
        guard signedOut != true else { return }
        items.removeAll { $0.id == item.id }
        items.insert(item, at: 0)
        count = badge ?? max(count, items.count)
    }

    /// How long a push's item stays though the app does not list it: its row may not have synced yet.
    static let syncGrace: TimeInterval = 60

    /// What the signed-in app knows: these notifications were read, `count` are unread, and, once its
    /// rows are the server's, `present` are all there are. An item for a notification that is gone
    /// (reading a channel deletes its notifications) leaves, unless its push came within a minute.
    mutating func sync(read: Set<String>, count: Int, present: Set<String>?, now: Date = Date()) {
        signedOut = nil
        items.removeAll { item in
            read.contains(item.id)
                || (present.map { !$0.contains(item.id) } == true && now.timeIntervalSince(item.at) > Self.syncGrace)
        }
        self.count = count
    }

    /// A channel was read (from a push's action): its items leave, and the count drops by as many
    /// notifications as were read.
    mutating func read(channelId: String, notifications: Int) {
        items.removeAll { $0.channelId == channelId }
        count -= notifications
    }
}
