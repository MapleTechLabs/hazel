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
        /// Kept for its grace though the server's count, which the inbox took, leaves it out (its
        /// notification is gone): a channel read must not take it out of the count again.
        var uncounted: Bool?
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
    /// Items past `maxAge` are left out here too, so the widget never draws one no write has pruned yet.
    static func read() -> WidgetInbox {
        guard let file, let data = try? Data(contentsOf: file) else { return .empty }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        guard var inbox = try? decoder.decode(WidgetInbox.self, from: data) else { return .empty }
        let oldest = Date().addingTimeInterval(-maxAge)
        inbox.items.removeAll { $0.at <= oldest }
        return inbox
    }

    /// The app's write: on `queue`, after any before it. It waits for the lock as long as it takes: a
    /// writer that dies holding it lets go with its process.
    static func write(_ change: @escaping @Sendable (inout WidgetInbox) -> Void) {
        queue.async { update(waiting: true, change) }
    }

    /// How many syncs were asked, so a delayed one knows a newer one came. Touched on `queue` only.
    nonisolated(unsafe) private static var syncs = 0

    /// The signed-in app's sync (`sync(read:count:present:)`), on `queue`. When it kept a push only for
    /// its grace, it runs again once the grace has passed, unless a newer one came meanwhile.
    /// `takenAt` is when the script read the rows, not when this runs: a push written between the two
    /// is newer than the rows, so it is kept and its count stands.
    static func sync(read: Set<String>, count: Int, present: Set<String>?, takenAt taken: Date) {
        queue.async {
            update(waiting: true) { $0.sync(read: read, count: count, present: present, takenAt: taken) }
            // Only a sync with the server's rows replaces a pending grace check: a cached one has no
            // rows to check against, so the earlier check still runs.
            guard let present else { return }
            syncs += 1
            let this = syncs
            queue.asyncAfter(deadline: .now() + syncGrace + 1) {
                // Not after a newer sync or a sign-out (which counts as one), nor on a signed-out inbox.
                guard syncs == this else { return }
                update(waiting: true) { inbox in
                    guard inbox.signedOut != true else { return }
                    inbox.pruneGone(present: present, takenAt: taken)
                }
            }
        }
    }

    /// Reads, changes and writes the inbox under a file lock (the app and the service run apart), then
    /// asks for a redraw when it changed. Never without the lock: the service waits two seconds at
    /// most (it has 30 in all), then leaves the inbox as it is.
    static func update(waiting: Bool = false, _ change: (inout WidgetInbox) -> Void) {
        guard let file else {
            log.error("[widget] no App Group container: the inbox is not kept")
            return
        }
        let changed: Bool = {
            let lock = file.deletingLastPathComponent().appendingPathComponent("widget-inbox.lock")
            let descriptor = open(lock.path, O_CREAT | O_RDWR, 0o644)
            guard descriptor >= 0 else {
                log.error("[widget] the inbox's lock does not open: not written")
                return false
            }
            defer { close(descriptor) }
            var locked = false
            if waiting {
                locked = flock(descriptor, LOCK_EX) == 0
            } else {
                for _ in 0 ..< 40 {
                    if flock(descriptor, LOCK_EX | LOCK_NB) == 0 { locked = true; break }
                    usleep(50_000)
                }
            }
            guard locked else {
                log.error("[widget] the inbox is locked: not written")
                return false
            }
            defer { flock(descriptor, LOCK_UN) }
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
        // A re-sync still waiting for its grace is the last account's: it never runs.
        queue.async { syncs += 1 }
        // The pictures go under the lock too, so a service saving one sees the mark first.
        write { inbox in
            inbox = .signedOutInbox
            if let pictures { try? FileManager.default.removeItem(at: pictures) }
        }
    }

    /// The service's: keeps a sender's picture, unless the inbox is signed out. The check and the
    /// write are one step under the lock sign-out takes, so no picture outlives a sign-out.
    static func savePicture(_ png: Data, of senderId: String) {
        guard let file = picture(of: senderId) else { return }
        var saved = false
        update { inbox in
            guard inbox.signedOut != true else { return }
            try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            saved = (try? png.write(to: file, options: .atomic)) != nil
        }
        if saved { reload() }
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
    /// The count is the app's only then: a cache's count would undo a newer push's badge.
    mutating func sync(read: Set<String>, count: Int, present: Set<String>?, takenAt: Date) {
        signedOut = nil
        items.removeAll { item in
            read.contains(item.id)
                || (present.map { !$0.contains(item.id) } == true && item.at <= takenAt
                    && takenAt.timeIntervalSince(item.at) > Self.syncGrace)
        }
        // A push newer than the rows already counted itself; the rows' count would undo it.
        if let present, !items.contains(where: { $0.at > takenAt }) {
            self.count = count
            for index in items.indices {
                items[index].uncounted = present.contains(items[index].id) ? nil : true
            }
        }
    }

    /// The grace check after a sync: items the snapshot taken at `takenAt` did not name, and that were
    /// already there then, leave. A push since is the snapshot's news, not its absence; the count is
    /// the newest writer's and stays.
    mutating func pruneGone(present: Set<String>, takenAt: Date) {
        items.removeAll { $0.at <= takenAt && !present.contains($0.id) }
    }

    /// A channel was read (from a push's action): its items leave, and the count drops by the read
    /// notifications that still had one. A sync drops an item when its notification is read or gone,
    /// so one it already took out of the count is never taken out twice; at worst the count stays
    /// high until the next sync.
    mutating func read(channelId: String, notifications: Set<String>) {
        let counted = items.filter {
            $0.channelId == channelId && notifications.contains($0.id) && $0.uncounted != true
        }.count
        items.removeAll { $0.channelId == channelId }
        count -= counted
    }
}
