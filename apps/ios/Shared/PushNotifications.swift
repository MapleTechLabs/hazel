import HazelUI
import os
import UIKit
import UserNotifications

/// Opens one of the app's paths (`/<org>/chat/<channel>`) in the native router (`AppModel`).
@MainActor
protocol PathOpener: AnyObject {
    func openPath(_ path: String)
}

/// Push notifications, as in Discord:
///
/// - **Registration** has one owner, `PushCenter`, driven by the session: the native script tells it
///   who signed in (`__native.shell.push.signedIn`, `script/push.ts`). It asks for permission, gets this device's APNs token,
///   registers it with the API itself (`pushDevice.register`) and keeps the API's address and the
///   user's id for the actions below (`PushAccount`). A new token from APNs is registered again. The
///   phone's VoIP token (`VoipPushes`, for calls) rides along on the same registration, and is
///   registered again when PushKit hands a new one.
/// - **Sign-out** (`__native.shell.push.signOut`) forgets the token on the API while
///   the session can still say whose it is (`pushDevice.unregister`), then forgets the account, so an
///   action never acts as the user who left. Every token sent to the API is kept on disk
///   (`PushTokens`) until it is unregistered, so a sign-out after a relaunch still forgets it. An
///   unregister that fails can't be retried later (the session ends with the sign-out, and the call
///   needs it), so the device then unregisters from APNs itself: APNs stops delivering to the token
///   and answers the API's next send with `Unregistered`, which deletes the API's row.
/// - **A tap** opens the message's channel (`hazel.path`).
/// - **A message's actions** (the `MESSAGE` category the API sends, `apps/backend/src/worker/objects/user/push.ts`):
///   Reply posts the typed text in the channel (a thread's push is the thread's own channel, so the
///   reply lands in the thread), and Mark as read reads the channel. Both run in the background,
///   without opening the app: the shell calls the API's `/rpc` itself, as the signed-in user (the
///   session in the keychain vault, as a bearer), then clears the channel's notifications here and
///   brings the badge down.
@MainActor
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // Before launch ends: a tap or an action that launched the app is handed to the delegate.
        LaunchMarks.mark("didFinishLaunching")
        PushCenter.shared.start()
        // At launch, so a VoIP push that launched the app (a DM call ringing) reaches it.
        VoipPushes.shared.start()
        // When the main queue runs again: batches from the script wait for it during launch.
        DispatchQueue.main.async { LaunchMarks.mark("mainQueue") }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        PushCenter.shared.registered(deviceToken.map { String(format: "%02x", $0) }.joined())
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
        PushCenter.shared.registrationFailed(error)
    }
}

enum PushError: LocalizedError {
    case denied
    case timedOut
    case signedOut
    case refused(String)

    var errorDescription: String? {
        switch self {
        case .denied: "notifications are not allowed"
        case .timedOut: "APNs gave no token"
        case .signedOut: "signed out"
        case let .refused(reason): reason
        }
    }
}

@MainActor
final class PushCenter: NSObject {
    static let shared = PushCenter()
    static let log = Logger(subsystem: "sh.hazel.app", category: "push")

    static let messageCategory = "MESSAGE"
    /// A DM call ringing (`apps/backend/src/worker/objects/user/call-ring.ts`): its ringtone is
    /// `Sounds/ring.caf`, and a tap opens the DM, where the call is.
    nonisolated static let callCategory = "CALL"
    static let replyAction = "REPLY"
    static let markReadAction = "MARK_READ"

    /// The APNs host this build's token belongs to (`pushDevice.register`'s `environment`).
    #if DEBUG
    nonisolated static let environment = "development"
    #else
    nonisolated static let environment = "production"
    #endif

    /// Whatever shows the app's screens, for a tap's path.
    weak var opener: (any PathOpener)?

    /// The device's registration with the API, for the signed-in user.
    enum Registration {
        case unregistered
        case registering(userId: String, attempt: Attempt, task: Task<String, any Error>)
        case registered(token: String, userId: String)
        case unregistering(task: Task<Void, Never>)
    }

    /// One registration in flight. A sign-out retires it: one that has not sent its token yet never
    /// does (so sign-out need not wait for permission or APNs), and one that has is waited for and
    /// unregistered. A rotation keeps the token it replaces until it has finished with it.
    @MainActor
    final class Attempt {
        /// The token registered before this one (a rotation's), still on the API until this ends.
        let previous: String?
        /// The token sent to `pushDevice.register`, once it has been (it may then be on the API).
        fileprivate(set) var token: String?
        fileprivate(set) var retired = false

        init(previous: String?) { self.previous = previous }
    }

    private(set) var registration: Registration = .unregistered
    /// Tokens sent to `pushDevice.register` whose request failed: the server may still have stored
    /// one (a lost response), so sign-out unregisters them too before the session goes.
    private var sentUnconfirmed: Set<String> = []
    /// The VoIP token last sent with a registration (nil: none), so one PushKit handed while a
    /// registration was out is sent once it settles.
    private var sentVoipToken: String?
    /// The last token APNs handed; a fresh one replaces it (`registered(_:)`).
    private var token: String?
    /// Each `deviceToken()` call's continuation, with its own timeout.
    private var waiting: [UUID: CheckedContinuation<String, any Error>] = [:]

    func start() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let reply = UNTextInputNotificationAction(
            identifier: Self.replyAction,
            title: "Reply",
            options: [.authenticationRequired],
            textInputButtonTitle: "Send",
            textInputPlaceholder: "Message"
        )
        let read = UNNotificationAction(identifier: Self.markReadAction, title: "Mark as read", options: [])
        center.setNotificationCategories([
            UNNotificationCategory(identifier: Self.messageCategory, actions: [reply, read], intentIdentifiers: []),
            UNNotificationCategory(identifier: Self.callCategory, actions: [], intentIdentifiers: []),
        ])
    }

    /// `userId` signed in on `api`: permission, this device's token, and its registration with the
    /// API. One registration at a time; a sign-out still forgetting the last user finishes first.
    @discardableResult
    func signedIn(api: String, userId: String) async throws -> [String: Any] {
        while case let .unregistering(task) = registration { await task.value }
        switch registration {
        case let .registered(token, current) where current == userId:
            return Self.answer(token)
        case let .registering(current, _, task) where current == userId:
            return Self.answer(try await task.value)
        case .registered, .registering:
            // Another user without a sign-out between (a sign-in on another install): forget the last one.
            await signOut()
            return try await signedIn(api: api, userId: userId)
        case .unregistered, .unregistering:
            break
        }
        // Tokens a launch before this one left for another account: this session can't unregister
        // them, and registering this device's token takes it from that account on the API.
        if let stored = PushAccount.current, stored.userId != userId || stored.api.absoluteString != api {
            PushTokens.clear()
        }
        guard PushAccount.save(api: api, userId: userId) else { throw PushError.refused("bad api") }
        let attempt = Attempt(previous: nil)
        let task = Task<String, any Error> { [weak self] in
            let granted = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])
            guard granted else { throw PushError.denied }
            guard let self else { throw PushError.signedOut }
            let token = try await self.deviceToken()
            try await self.commit(token, for: attempt)
            return token
        }
        registration = .registering(userId: userId, attempt: attempt, task: task)
        do {
            let token = try await task.value
            // A sign-out meanwhile took the registration over: it forgets this token itself.
            if case let .registering(_, _, current) = registration, current == task {
                sentUnconfirmed.remove(token)
                registration = .registered(token: token, userId: userId)
                PushCenter.log.log("[push] registered \(token.prefix(8), privacy: .public)…")
                rotateIfStale()
                voipTokenChanged()
            }
            return Self.answer(token)
        } catch {
            if case let .registering(_, _, current) = registration, current == task {
                if let sent = attempt.token { sentUnconfirmed.insert(sent) }
                registration = .unregistered
            }
            throw error
        }
    }

    /// Sends `token` to `pushDevice.register` for `attempt`, unless a sign-out retired it first. On
    /// the main actor, so a sign-out sees either a retired attempt or the token it must unregister.
    private func commit(_ token: String, for attempt: Attempt) async throws {
        guard !attempt.retired else { throw PushError.signedOut }
        attempt.token = token
        PushTokens.add(token)
        let voipToken = VoipPushes.shared.token
        sentVoipToken = voipToken
        try await PushActions.register(token, voipToken: voipToken)
    }

    /// Signed out: the API forgets every token this device may have registered for the account (this
    /// launch's and any an earlier launch left, `PushTokens`), with the session still in the keychain,
    /// then the account is forgotten here. Never fails, and is bounded by the requests' own timeouts
    /// (a registration still waiting for permission or APNs is retired, not waited for), so the script
    /// waits for it before it ends the session. An unregister that fails turns the device's APNs
    /// registration off (`forget(unregistered:)`), so the account's pushes stop all the same.
    func signOut() async {
        // Another account's messages never stay on the home screen.
        WidgetInbox.signOut()
        let strays = sentUnconfirmed.union(PushTokens.all)
        sentUnconfirmed = []
        switch registration {
        case let .unregistering(task):
            return await task.value
        case .unregistered:
            guard !strays.isEmpty else {
                forget(unregistered: true)
                return
            }
            let task = Task<Void, Never> {
                var all = true
                for token in strays { all = await Self.unregister(token) && all }
                self.forget(unregistered: all)
            }
            registration = .unregistering(task: task)
            await finish(task)
        case let .registering(_, attempt, pending):
            attempt.retired = true
            let task = Task<Void, Never> {
                var all = true
                for token in strays where token != attempt.token && token != attempt.previous {
                    all = await Self.unregister(token) && all
                }
                // Sent, so it may be on the API whether or not it answered: wait it out, then forget it.
                if let token = attempt.token {
                    _ = await pending.result
                    all = await Self.unregister(token) && all
                }
                // A rotation's old token is on the API until the rotation unregisters it.
                if let previous = attempt.previous, previous != attempt.token {
                    all = await Self.unregister(previous) && all
                }
                self.forget(unregistered: all)
            }
            registration = .unregistering(task: task)
            await finish(task)
        case let .registered(token, _):
            let task = Task<Void, Never> {
                var all = await Self.unregister(token)
                for stray in strays where stray != token { all = await Self.unregister(stray) && all }
                self.forget(unregistered: all)
            }
            registration = .unregistering(task: task)
            await finish(task)
        }
    }

    /// The end of a sign-out: the account and its tokens are forgotten here. A token the API may still
    /// hold (`unregistered` false) can't be unregistered later, as the session goes with the sign-out:
    /// the device leaves APNs instead, so nothing reaches it with that token, and the API's next send
    /// to it is answered `Unregistered` and deletes its row. The next sign-in registers again.
    private func forget(unregistered: Bool) {
        if !unregistered {
            PushCenter.log.error("[push] a token may still be on the API: leaving APNs")
            UIApplication.shared.unregisterForRemoteNotifications()
            token = nil
        }
        PushTokens.clear()
        PushAccount.forget()
        sentVoipToken = nil
    }

    private func finish(_ task: Task<Void, Never>) async {
        await task.value
        if case let .unregistering(current) = registration, current == task { registration = .unregistered }
    }

    /// Whether the API forgot `token` (it is then no longer kept, `PushTokens`).
    @discardableResult
    private static func unregister(_ token: String) async -> Bool {
        do {
            try await PushActions.unregister(token)
            PushTokens.remove(token)
            PushCenter.log.log("[push] unregistered \(token.prefix(8), privacy: .public)…")
            return true
        } catch {
            PushCenter.log.error("[push] unregister failed: \(error.localizedDescription, privacy: .public)")
            return false
        }
    }

    private static func answer(_ token: String) -> [String: Any] {
        ["token": token, "bundleId": Bundle.main.bundleIdentifier ?? "", "environment": environment]
    }

    /// This device's token: asks APNs each time (iOS answers at once, and with a new token after a
    /// restore or reinstall), each caller with its own timeout. Past it, the last token, if any.
    private func deviceToken() async throws -> String {
        let id = UUID()
        let timeout = Task { [weak self] in
            try await Task.sleep(for: .seconds(20))
            self?.resume(id, with: .failure(PushError.timedOut))
        }
        defer { timeout.cancel() }
        do {
            return try await withCheckedThrowingContinuation { continuation in
                waiting[id] = continuation
                UIApplication.shared.registerForRemoteNotifications()
            }
        } catch PushError.timedOut {
            guard let token else { throw PushError.timedOut }
            return token
        }
    }

    func registered(_ token: String) {
        self.token = token
        let resumed = waiting
        waiting = [:]
        for continuation in resumed.values { continuation.resume(returning: token) }
        // Mid-registration, the registration picks the latest token up once it settles.
        rotateIfStale()
    }

    /// APNs handed a token other than the registered one: register the latest, then forget the old.
    private func rotateIfStale() {
        guard case let .registered(old, userId) = registration, let latest = token, latest != old else { return }
        let attempt = Attempt(previous: old)
        let task = Task<String, any Error> {
            try await self.commit(latest, for: attempt)
            await Self.unregister(old)
            return latest
        }
        registration = .registering(userId: userId, attempt: attempt, task: task)
        Task { await self.settleRotation(task, userId: userId, attempt: attempt) }
    }

    private func settleRotation(_ task: Task<String, any Error>, userId: String, attempt: Attempt) async {
        let result = await task.result
        guard case let .registering(_, _, still) = registration, still == task else { return }
        switch result {
        case let .success(token):
            sentUnconfirmed.remove(token)
            registration = .registered(token: token, userId: userId)
            // A newer token arrived while this one registered.
            rotateIfStale()
            voipTokenChanged()
        case let .failure(error):
            // The old token was never unregistered: it is still this device's registration.
            PushCenter.log.error("[push] re-register failed: \(error.localizedDescription, privacy: .public)")
            if let sent = attempt.token, sent != attempt.previous { sentUnconfirmed.insert(sent) }
            registration = attempt.previous.map { .registered(token: $0, userId: userId) } ?? .unregistered
        }
    }

    /// PushKit handed a new VoIP token (or took it back): the registered device carries it from now.
    /// A registration under way reads it when it sends.
    func voipTokenChanged() {
        guard case let .registered(token, _) = registration else { return }
        let voipToken = VoipPushes.shared.token
        guard voipToken != sentVoipToken else { return }
        sentVoipToken = voipToken
        Task {
            do { try await PushActions.register(token, voipToken: voipToken) } catch {
                PushCenter.log.error("[push] voip token not registered: \(error.localizedDescription, privacy: .public)")
            }
        }
    }

    func registrationFailed(_ error: any Error) {
        PushCenter.log.error("[push] no APNs token: \(error.localizedDescription, privacy: .public)")
        let resumed = waiting
        waiting = [:]
        for continuation in resumed.values { continuation.resume(throwing: error) }
    }

    private func resume(_ id: UUID, with result: Result<String, any Error>) {
        waiting.removeValue(forKey: id)?.resume(with: result)
    }

    fileprivate func open(_ push: PushRef) {
        guard let path = push.path else { return }
        opener?.openPath(path)
    }

    fileprivate func perform(_ action: String, on push: PushRef, text: String?) async {
        switch action {
        case Self.replyAction:
            guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return }
            do {
                try await PushActions.reply(text, to: push)
            } catch {
                PushCenter.log.error("[push] reply failed: \(error.localizedDescription, privacy: .public)")
                await Self.tellReplyFailed(push)
                return
            }
            // Replying reads the channel, as sending from it does. The reply is out either way, so
            // a failure here is only logged: reporting it as unsent would have it sent twice.
            await markRead(push)
        case Self.markReadAction:
            await markRead(push)
        default:
            return
        }
    }

    private func markRead(_ push: PushRef) async {
        do {
            try await PushActions.markRead(push)
            await Self.clearDelivered(push)
        } catch {
            PushCenter.log.error("[push] markRead failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Takes the channel's notifications off the screen and the badge down by as many, from the badge
    /// shown now: each push set it, and so did the app and any earlier action here, so a 0 stays 0.
    private static func clearDelivered(_ push: PushRef) async {
        let center = UNUserNotificationCenter.current()
        let deliveredNotifications = await center.deliveredNotifications()
            .filter { $0.request.content.threadIdentifier == push.channelId }
        let delivered = deliveredNotifications.map(\.request.identifier)
        let read = Set(delivered + [push.requestId])
        center.removeDeliveredNotifications(withIdentifiers: Array(read))
        // The widget counts notifications, not alerts: a local one (a failed reply) is not one.
        let notifications = Set(deliveredNotifications.compactMap {
            ($0.request.content.userInfo["hazel"] as? [String: Any])?["notificationId"] as? String
        } + [push.notificationId].compactMap { $0 })
        let channelId = push.channelId, count = notifications.count
        WidgetInbox.write { $0.read(channelId: channelId, notifications: count) }
        // Deprecated, but iOS has no other way to read the badge shown (only to set it).
        let shown = UIApplication.shared.applicationIconBadgeNumber
        guard shown > 0 else { return }
        try? await center.setBadgeCount(max(0, shown - read.count))
    }

    /// A reply that did not go out says so, so the text is not silently lost.
    private static func tellReplyFailed(_ push: PushRef) async {
        let content = UNMutableNotificationContent()
        content.title = "Your reply wasn't sent"
        content.body = "Open Hazel to try again."
        content.threadIdentifier = push.channelId
        if let path = push.path { content.userInfo = ["hazel": ["path": path, "channelId": push.channelId]] }
        try? await UNUserNotificationCenter.current().add(
            UNNotificationRequest(identifier: "reply-failed-\(push.requestId)", content: content, trigger: nil)
        )
    }
}

extension PushCenter: UNUserNotificationCenterDelegate {
    /// In the app: shown as on the lock screen (the API holds a push back while a client is in use),
    /// with the user's own sound rather than the push's (`NotificationSounds`: on or off, which, how
    /// loud, and not again within the cooldown). A call rings with its own ringtone, in the app too:
    /// it is someone waiting for an answer, not news.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        // Signed out: a push still on its way for the account that left is not shown.
        guard PushAccount.current != nil else { return [] }
        if notification.request.content.categoryIdentifier == Self.callCategory {
            return [.banner, .list, .sound]
        }
        await MainActor.run { _ = NotificationSounds.playForMessage() }
        return [.banner, .list]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard let push = PushRef(response.notification) else { return }
        let action = response.actionIdentifier
        let text = (response as? UNTextInputNotificationResponse)?.userText
        if action == UNNotificationDefaultActionIdentifier {
            await MainActor.run { PushCenter.shared.open(push) }
            return
        }
        await PushCenter.shared.perform(action, on: push, text: text)
    }
}

/// What a push names (`ApnsPayload.hazel`, `apps/backend/src/services/apns.ts`).
struct PushRef: Sendable {
    let requestId: String
    let channelId: String
    /// The notification the push is about; a local alert (a failed reply) has none.
    let notificationId: String?
    let path: String?
    let messageId: String?
    let organizationId: String?

    nonisolated init?(_ notification: UNNotification) {
        let content = notification.request.content
        guard let hazel = content.userInfo["hazel"] as? [String: Any], let channelId = hazel["channelId"] as? String else {
            return nil
        }
        requestId = notification.request.identifier
        self.channelId = channelId
        notificationId = hazel["notificationId"] as? String
        path = hazel["path"] as? String
        messageId = hazel["messageId"] as? String
        organizationId = hazel["organizationId"] as? String
    }
}

/// The API and the user the script registered this device for: who the actions act as.
enum PushAccount {
    private static let apiKey = "sh.hazel.push.api"
    private static let userKey = "sh.hazel.push.user"

    struct Account {
        let api: URL
        let userId: String
    }

    nonisolated static var current: Account? {
        guard let api = UserDefaults.standard.string(forKey: apiKey).flatMap(URL.init(string:)),
              let userId = UserDefaults.standard.string(forKey: userKey)
        else { return nil }
        return Account(api: api, userId: userId)
    }

    /// Only an https API (or http on this machine, a local stack).
    static func save(api: String, userId: String) -> Bool {
        guard let url = URL(string: api), let host = url.host,
              url.scheme == "https" || (url.scheme == "http" && ["localhost", "127.0.0.1"].contains(host)),
              !userId.isEmpty
        else { return false }
        UserDefaults.standard.set(api, forKey: apiKey)
        UserDefaults.standard.set(userId, forKey: userKey)
        return true
    }

    static func forget() {
        UserDefaults.standard.removeObject(forKey: apiKey)
        UserDefaults.standard.removeObject(forKey: userKey)
    }
}

/// Tokens this device sent to `pushDevice.register` for the account in `PushAccount`, until the API
/// forgets them: they outlive a relaunch, so a sign-out unregisters a token an earlier launch left.
enum PushTokens {
    private static let key = "sh.hazel.push.tokens"

    static var all: Set<String> { Set(UserDefaults.standard.stringArray(forKey: key) ?? []) }

    static func add(_ token: String) { store(all.union([token])) }

    static func remove(_ token: String) { store(all.subtracting([token])) }

    static func clear() { UserDefaults.standard.removeObject(forKey: key) }

    private static func store(_ tokens: Set<String>) {
        if tokens.isEmpty { clear() } else { UserDefaults.standard.set(tokens.sorted(), forKey: key) }
    }
}

/// The API calls the actions make: one RPC each over `POST /rpc` (NDJSON, as the script's own client
/// sends them), with the session as a bearer, so the API authorizes them as any other call.
enum PushActions {
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.timeoutIntervalForRequest = 20
        return URLSession(configuration: configuration)
    }()

    /// `pushDevice.register`: this device's token for the signed-in user (idempotent), with its VoIP
    /// token when PushKit has handed one (absent, the API forgets any it had).
    nonisolated static func register(_ token: String, voipToken: String?) async throws {
        var payload: [String: Any] = [
            "token": token,
            "environment": PushCenter.environment,
            "bundleId": Bundle.main.bundleIdentifier ?? "",
        ]
        if let voipToken { payload["voipToken"] = voipToken }
        try await call("pushDevice.register", payload)
    }

    /// `pushDevice.unregister`: the API forgets this device's token.
    nonisolated static func unregister(_ token: String) async throws {
        try await call("pushDevice.unregister", ["token": token])
    }

    /// `channelMember.clearNotifications`: the channel read, its notifications gone.
    nonisolated static func markRead(_ push: PushRef) async throws {
        try await call("channelMember.clearNotifications", ["channelId": push.channelId])
    }

    /// `message.create` in the push's channel, sent once (nothing retries it; a failure tells the user).
    nonisolated static func reply(_ text: String, to push: PushRef) async throws {
        guard let account = PushAccount.current else { throw PushError.signedOut }
        try await call("message.create", [
            "channelId": push.channelId,
            "authorId": account.userId,
            "content": text,
            "embeds": NSNull(),
            "replyToMessageId": NSNull(),
            "threadChannelId": NSNull(),
            "deletedAt": NSNull(),
            "clientNonce": UUID().uuidString.lowercased(),
        ])
    }

    nonisolated private static func call(_ tag: String, _ payload: [String: Any]) async throws {
        guard let account = PushAccount.current, let credential = NativeVault.sessionCredential() else {
            throw PushError.signedOut
        }
        var request = URLRequest(url: account.api.appendingPathComponent("rpc"))
        request.httpMethod = "POST"
        request.setValue("application/ndjson", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
        let message: [String: Any] = ["_tag": "Request", "id": "1", "tag": tag, "payload": payload, "headers": []]
        var body = try JSONSerialization.data(withJSONObject: message)
        body.append(0x0A)
        request.httpBody = body
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw PushError.refused("\(tag): HTTP \(status)") }
        try exitOf(data, tag: tag)
    }

    /// The answer's `Exit` line: a success, or the failure's first error tag.
    nonisolated static func exitOf(_ data: Data, tag: String) throws {
        for line in data.split(separator: 0x0A) {
            guard let object = try? JSONSerialization.jsonObject(with: Data(line)) as? [String: Any],
                  object["_tag"] as? String == "Exit", let exit = object["exit"] as? [String: Any]
            else { continue }
            if exit["_tag"] as? String == "Success" { return }
            let cause = (exit["cause"] as? [[String: Any]])?.first
            let error = (cause?["error"] as? [String: Any])?["_tag"] as? String
            throw PushError.refused("\(tag): \(error ?? "failed")")
        }
        throw PushError.refused("\(tag): no answer")
    }
}

extension NativeVault {
    /// The session credential in the vault's record (`@yielded/auth`'s `VaultRecord`:
    /// `credentials.session.{credential, expiresAtMillis}`), while it has not expired.
    nonisolated static func sessionCredential() -> String? {
        guard let record = read(),
              let object = try? JSONSerialization.jsonObject(with: Data(record.utf8)) as? [String: Any],
              let session = (object["credentials"] as? [String: Any])?["session"] as? [String: Any],
              let credential = session["credential"] as? String, !credential.isEmpty
        else { return nil }
        if let expires = (session["expiresAtMillis"] as? NSNumber)?.doubleValue,
           expires <= Date().timeIntervalSince1970 * 1000 {
            return nil
        }
        return credential
    }
}
