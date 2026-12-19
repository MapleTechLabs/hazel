import Foundation
import JavaScriptCore
import os
import QuartzCore
import UIKit
import HazelUI

/// The app's script (`script/entry.ts`) in a bare JavaScriptCore context on its own thread
/// (`JSEngine`): the shared screens commit `ts:*` trees that HazelUI's `TreeHost` applies on the main
/// actor. One runtime per install: changing the install starts a new one (`AppModel.restart`).
@MainActor
final class AppRuntime {
    nonisolated static let log = Logger(subsystem: "sh.hazel.app", category: "runtime")

    let engine = JSEngine()
    let host: TreeHost
    var tree: Tree { host.tree }
    private var started = false
    /// The platform the JS thread installed, for `stop`.
    private let installed = InstalledPlatform()
    /// This runtime's calls (`VoiceBridge`): ended, and closed to late joins, by `stop`.
    private let voice = VoiceOwner()

    init(shell: ShellCommands) {
        host = TreeHost(engine: engine)
        // The first batch on screen, and what the launch's first batches cost: the hop to the main
        // thread waits until UIKit has finished launching.
        host.onApplied = { batch, trace, started, done in
            LaunchMarks.mark("applied")
            guard batch.seq <= 3 else { return }
            let ms = { (seconds: CFTimeInterval) in String(format: "%.1f", seconds * 1000) }
            AppRuntime.log.log("""
            [launch] batch \(batch.seq) \(trace.kind, privacy: .public) ops=\(batch.ops.count) bytes=\(trace.bytes) \
            decode=\(ms(trace.decoded - trace.posted), privacy: .public) \
            hop=\(ms(started - trace.decoded), privacy: .public) apply=\(ms(done - started), privacy: .public)
            """)
        }
        let engine = self.engine
        let server = AppServer.current
        let installed = self.installed
        let voice = self.voice
        let providers = HazelExtensions.providerEvents
        hooks.append { context in
            installed.platform = NativePlatform.install(
                in: context,
                config: NativePlatformConfig(apiUrl: server.api, standInToken: AppServer.standInToken),
                perform: { block in engine.perform("platform") { _ in block() } }
            )
            let native = context.objectForKeyedSubscript("__native")
            let mark: @convention(block) (String) -> Void = { name in LaunchMarks.mark(name) }
            native?.setObject(providers, forKeyedSubscript: "providers" as NSString)
            native?.setObject(mark, forKeyedSubscript: "mark" as NSString)
            let onScript: @Sendable (@escaping @Sendable () -> Void) -> Void = { block in
                engine.perform("shell") { _ in block() }
            }
            native?.setObject(
                shell.object(in: context, server: server, voice: voice, onScript: onScript),
                forKeyedSubscript: "shell" as NSString
            )
        }
    }

    private var hooks: [@Sendable (JSContext) -> Void] = []

    /// Ends this runtime: its sockets and requests stop and its JS thread ends (a sign-out, another
    /// install). The tree it drew is dropped with it.
    func stop() {
        VoiceBridge.endCall(for: voice)
        let installed = self.installed
        engine.perform("stop") { engine in
            installed.platform?.shutdown()
            installed.platform = nil
            engine.stop()
        }
    }

    /// Paths that arrived before the script ran (a cold start's deep link or push).
    private var pendingPaths: [String] = []

    /// Hands an in-app path to the script (`__hazel.openPath`, `script/entry.ts`).
    func openPath(_ path: String) {
        guard started else { return pendingPaths.append(path) }
        engine.perform("openPath") { engine in _ = engine.call("openPath", with: [path]) }
    }

    /// Joins `channelId`'s call through the script (`__hazel.joinCall`): a call tapped in Recents.
    /// Before the script runs it waits, as a path does.
    func joinCall(channelId: String, name: String) {
        guard started else { return pendingJoin = (channelId, name) }
        engine.perform("joinCall") { engine in _ = engine.call("joinCall", with: [channelId, name]) }
    }

    private var pendingJoin: (channelId: String, name: String)?

    /// Leaves `channelId`'s call through the script (`__hazel.leaveCall`): it was hung up in the
    /// system's call screen, or its answered ring was before the call was joined. Before the script
    /// runs, the join waiting for it is dropped.
    func leaveCall(channelId: String) {
        guard started else {
            if pendingJoin?.channelId == channelId { pendingJoin = nil }
            return
        }
        engine.perform("leaveCall") { engine in _ = engine.call("leaveCall", with: [channelId]) }
    }

    func start() {
        guard !started else { return }
        started = true
        guard let url = Bundle.main.url(forResource: "hazel", withExtension: "js", subdirectory: "script"),
              let script = try? String(contentsOf: url, encoding: .utf8)
        else {
            Self.log.error("[app] hazel.js missing from the bundle")
            return
        }
        let hooks = self.hooks
        let paths = pendingPaths
        pendingPaths = []
        let join = pendingJoin
        pendingJoin = nil
        LaunchMarks.mark("start")
        engine.perform("mount") { engine in
            let began = CACurrentMediaTime()
            engine.boot(ready: hooks)
            LaunchMarks.mark("booted")
            engine.evaluate(script, url: url)
            for path in paths { _ = engine.call("openPath", with: [path]) }
            if let join { _ = engine.call("joinCall", with: [join.channelId, join.name]) }
            Self.log.log("[app] script eval \(String(format: "%.1f", (CACurrentMediaTime() - began) * 1000), privacy: .public)ms")
        }
    }
}

/// Cold-start milestones as `os_signpost` events (Instruments' Points of Interest, `xctrace`'s App
/// Launch) and log lines with the time since the process started: the shell's (`start`, `booted`,
/// `applied`) and the script's (`__native.mark`, `script/marks.ts`). Only each name's first counts.
enum LaunchMarks {
    private static let signposter = OSSignposter(subsystem: "sh.hazel.app", category: .pointsOfInterest)
    private static let seen = OSAllocatedUnfairLock(initialState: Set<String>())

    static func mark(_ name: String) {
        guard seen.withLock({ $0.insert(name).inserted }) else { return }
        signposter.emitEvent("launch", "\(name, privacy: .public)")
        let ms = (Date().timeIntervalSince1970 - processStart) * 1000
        AppRuntime.log.log("[launch] \(name, privacy: .public) \(String(format: "%.0f", ms), privacy: .public)ms")
    }

    /// When the kernel started this process (before `main`, so dyld and static init count).
    private static let processStart: TimeInterval = {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var name: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&name, 4, &info, &size, nil, 0) == 0 else { return Date().timeIntervalSince1970 }
        let start = info.kp_proc.p_un.__p_starttime
        return TimeInterval(start.tv_sec) + TimeInterval(start.tv_usec) / 1_000_000
    }()
}

/// Written once on the JS thread (the install hook), then read there by `stop`.
private final class InstalledPlatform: @unchecked Sendable {
    var platform: NativePlatform?
}

/// The install the app talks to: the one chosen on the sign-in screen (`ChosenServer`), else the
/// build's. A debug run points elsewhere (the offline fixture, `scripts/fixture-backend.ts`) with
/// launch arguments `-HazelApiUrl <url> -HazelToken fixture`, or `HAZEL_API_URL` / `HAZEL_TOKEN`.
struct AppServer: Sendable {
    let app: String
    let api: String
    let cdn: String?
    let isDefault: Bool

    static var current: AppServer {
        let info = Bundle.main.object(forInfoDictionaryKey: "HazelApiUrl") as? String
        return AppServer(
            app: debug("HazelAppUrl", "HAZEL_APP_URL") ?? AppOrigin.current.absoluteString.trimmingSuffix("/"),
            api: debug("HazelApiUrl", "HAZEL_API_URL") ?? ChosenServer.apiURL ?? info.flatMap { $0.isEmpty ? nil : $0 } ?? "https://api.hazel.sh",
            cdn: ChosenServer.cdnURL ?? "https://cdn.hazel.sh",
            isDefault: ChosenServer.document == nil
        )
    }

    /// A debug run against the local fixture signs in as its stand-in user (loopback only, see
    /// `NativePlatformConfig`).
    static var standInToken: String? { debug("HazelToken", "HAZEL_TOKEN") }

    /// A launch argument (`-<key> <value>`, read through UserDefaults) or environment variable.
    private static func debug(_ argument: String, _ variable: String) -> String? {
        UserDefaults.standard.string(forKey: argument) ?? ProcessInfo.processInfo.environment[variable]
    }
}

/// What the script asks of the app (`script/shell.ts`): the install, and a fresh start (after a
/// sign-out).
struct ShellCommands: Sendable {
    let setServer: @MainActor @Sendable (String?) -> Void
    /// A fresh script; a path (a full load's) opens in it once it has started.
    let restart: @MainActor @Sendable (String?) -> Void

    /// `onScript` runs a block on the script's thread (a reply to a call that answers later).
    func object(
        in context: JSContext,
        server: AppServer,
        voice: VoiceOwner,
        onScript: @escaping @Sendable (@escaping @Sendable () -> Void) -> Void
    ) -> JSValue {
        let object = JSValue(newObjectIn: context)!
        let serverObject = JSValue(newObjectIn: context)!
        serverObject.setObject(server.app, forKeyedSubscript: "app" as NSString)
        serverObject.setObject(server.api, forKeyedSubscript: "api" as NSString)
        serverObject.setObject(server.cdn.map { $0 as Any } ?? NSNull(), forKeyedSubscript: "cdn" as NSString)
        serverObject.setObject(server.isDefault, forKeyedSubscript: "isDefault" as NSString)
        object.setObject(serverObject, forKeyedSubscript: "server" as NSString)
        let set: @convention(block) (JSValue) -> Void = { [setServer] document in
            let value = document.isString ? document.toString() : nil
            DispatchQueue.main.async { MainActor.assumeIsolated { setServer(value) } }
        }
        let restart: @convention(block) (JSValue) -> Void = { [restart] path in
            let value = path.isString ? path.toString() : nil
            DispatchQueue.main.async { MainActor.assumeIsolated { restart(value) } }
        }
        // Not the app's own: the system opens it (Safari, another app).
        let openUrl: @convention(block) (String) -> Void = { url in
            guard let target = URL(string: url) else { return }
            DispatchQueue.main.async { MainActor.assumeIsolated { UIApplication.shared.open(target) } }
        }
        object.setObject(set, forKeyedSubscript: "setServer" as NSString)
        object.setObject(openUrl, forKeyedSubscript: "openUrl" as NSString)
        object.setObject(restart, forKeyedSubscript: "restart" as NSString)
        object.setObject(Self.push(in: context, onScript: onScript), forKeyedSubscript: "push" as NSString)
        object.setObject(ThemeSettings.object(in: context), forKeyedSubscript: "theme" as NSString)
        object.setObject(ShareFile.object(in: context), forKeyedSubscript: "shareFile" as NSString)
        object.setObject(Self.sounds(in: context, onScript: onScript), forKeyedSubscript: "sounds" as NSString)
        object.setObject(Self.widget(in: context), forKeyedSubscript: "widget" as NSString)
        object.setObject(
            VoiceBridge.object(in: context, owner: voice, onScript: onScript),
            forKeyedSubscript: "voice" as NSString
        )
        return object
    }

    /// `__native.shell.sounds` (`script/sounds.ts`): the notification sound settings and previews.
    private static func sounds(
        in context: JSContext,
        onScript: @escaping @Sendable (@escaping @Sendable () -> Void) -> Void
    ) -> JSValue {
        let settings: @convention(block) () -> Any = { NotificationSounds.storedJson ?? NSNull() }
        let setSettings: @convention(block) (String) -> Void = { NotificationSounds.store($0) }
        let testSound: @convention(block) () -> Void = {
            Task { @MainActor in NotificationSounds.test() }
        }
        let testNotification: @convention(block) (JSValue) -> Void = { done in
            let reply = ScriptValue(done)
            Task { @MainActor in
                let shown = await NotificationSounds.testNotification()
                onScript { _ = reply.value.call(withArguments: [shown]) }
            }
        }
        let object = JSValue(newObjectIn: context)!
        object.setObject(settings, forKeyedSubscript: "settings" as NSString)
        object.setObject(setSettings, forKeyedSubscript: "setSettings" as NSString)
        object.setObject(testSound, forKeyedSubscript: "testSound" as NSString)
        object.setObject(testNotification, forKeyedSubscript: "testNotification" as NSString)
        return object
    }

    /// `__native.shell.widget` (`script/widget.ts`): which notifications were read lately and how many
    /// are unread, and a start with no session, for the home screen widget's inbox (`WidgetInbox`).
    private static func widget(in context: JSContext) -> JSValue {
        let sync: @convention(block) ([String], Int, JSValue, Double) -> Void = { read, count, present, takenAt in
            let read = Set(read)
            let present = present.isArray ? (present.toArray() as? [String]).map(Set.init) : nil
            WidgetInbox.sync(read: read, count: count, present: present, takenAt: Date(timeIntervalSince1970: takenAt / 1000))
        }
        let signedOut: @convention(block) () -> Void = { WidgetInbox.signOut() }
        let object = JSValue(newObjectIn: context)!
        object.setObject(sync, forKeyedSubscript: "sync" as NSString)
        object.setObject(signedOut, forKeyedSubscript: "signedOut" as NSString)
        return object
    }

    /// `__native.shell.push` (`script/push.ts`): the signed-in user for the push owner, and the
    /// sign-out that forgets the device, answered through `done` on the JS thread.
    private static func push(
        in context: JSContext,
        onScript: @escaping @Sendable (@escaping @Sendable () -> Void) -> Void
    ) -> JSValue {
        let signedIn: @convention(block) (String, String) -> Void = { api, userId in
            Task { @MainActor in
                do {
                    try await PushCenter.shared.signedIn(api: api, userId: userId)
                } catch {
                    PushCenter.log.error("[push] not registered: \(error.localizedDescription, privacy: .public)")
                }
            }
        }
        let signOut: @convention(block) (JSValue) -> Void = { done in
            let reply = ScriptValue(done)
            Task { @MainActor in
                await PushCenter.shared.signOut()
                onScript { _ = reply.value.call(withArguments: []) }
            }
        }
        let object = JSValue(newObjectIn: context)!
        object.setObject(signedIn, forKeyedSubscript: "signedIn" as NSString)
        object.setObject(signOut, forKeyedSubscript: "signOut" as NSString)
        return object
    }
}

extension String {
    func trimmingSuffix(_ suffix: String) -> String { hasSuffix(suffix) ? String(dropLast(suffix.count)) : self }
}

/// A JS value handed back to the script's thread, the only one that touches it.
private final class ScriptValue: @unchecked Sendable {
    let value: JSValue
    init(_ value: JSValue) { self.value = value }
}
