import HazelUI
import Intents
import SwiftUI

/// The native Hazel app (`docs/ios-native.md`): the shared `hazel` screens drawn by HazelUI, the
/// script in JavaScriptCore. Every route is a native screen; a web view draws only a bot's HTML
/// page under its message (`HtmlRender.swift`).
@main
struct HazelApp: App {
    /// Push notifications: the delegate that hears the APNs token, taps and actions.
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var model: AppModel

    init() {
        LaunchMarks.mark("appInit")
        Inter.register()
        LaunchMarks.mark("fonts")
        let model = MainActor.assumeIsolated {
            KeyboardState.start()
            ThemeSettings.restore()
            // Calls own the audio session themselves (`CallAudio`), not LiveKit.
            CallAudio.prepare()
            let model = AppModel()
            PushCenter.shared.opener = model
            // An answered ring joins its call through the script, as a tap in Recents does.
            CallCenter.shared.onAnswer = { [weak model] channelId, name in
                model?.runtime.joinCall(channelId: channelId, name: name)
            }
            // Hung up in the system's call screen (an answered ring not joined yet included).
            CallCenter.shared.onHungUp = { [weak model] channelId in
                model?.runtime.leaveCall(channelId: channelId)
            }
            return model
        }
        _model = State(initialValue: model)
    }

    var body: some Scene {
        WindowGroup {
            AppRoot(model: model)
                // A deep link (`hazelchat:///acme/chat/c1`) opens its page, cold start or not.
                .onOpenURL { url in
                    #if DEBUG
                    // `hazelchat://debug-voip?kind=call&channelId=…&title=…[&startedAt=…]`: a VoIP
                    // push as the API sends it, for the simulator, which receives none.
                    if url.host == "debug-voip" { return VoipPushes.debugReceive(url) }
                    #endif
                    AppLinks.path(of: url).map(model.openPath)
                }
                // A call in the phone's Recents (CallKit's handle is the channel): joined again.
                .onContinueUserActivity("INStartCallIntent") { activity in
                    guard let intent = activity.interaction?.intent as? INStartCallIntent,
                          let person = intent.contacts?.first,
                          let channelId = person.personHandle?.value
                    else { return }
                    let name = person.displayName == channelId ? "" : person.displayName
                    model.runtime.joinCall(channelId: channelId, name: name.isEmpty ? "Call" : name)
                }
        }
    }
}

/// The running script; one per install (`restart`).
@MainActor
@Observable
final class AppModel: PathOpener {
    private(set) var runtime: AppRuntime!

    init() {
        runtime = makeRuntime()
        // The script loads while SwiftUI builds the first frame, not after it (`.task` still starts a
        // replaced runtime; `start` runs once).
        runtime.start()
        HtmlRenders.register()
        GifPickers.register()
        CallVideos.register()
    }

    /// Each runtime's shell commands name it, so a command from a runtime already replaced (a
    /// second sign-out still in flight in the old script) does not start the new one over.
    private func makeRuntime() -> AppRuntime {
        let generation = UUID()
        runtimeGeneration = generation
        return AppRuntime(shell: ShellCommands(
            setServer: { [weak self] document in
                guard let self, self.runtimeGeneration == generation else { return }
                ChosenServer.set(document)
                self.restart()
            },
            restart: { [weak self] path in
                guard let self, self.runtimeGeneration == generation else { return }
                self.restart(opening: path)
            }
        ))
    }

    @ObservationIgnored private var runtimeGeneration = UUID()

    /// An in-app path (a push's, a link's): the shell opens it (`PhoneShell`'s `ShellIntents`).
    func openPath(_ path: String) {
        guard path.hasPrefix("/"), !path.hasPrefix("//") else { return }
        runtime.openPath(path)
    }

    /// Starts over on another install (or Hazel's again): a fresh script. `path`
    /// waits in the new runtime until its script has started.
    func restart(opening path: String? = nil) {
        runtime.stop()
        runtime = makeRuntime()
        if let path { openPath(path) }
        runtime.start()
    }
}

struct AppRoot: View {
    let model: AppModel

    var body: some View {
        ZStack {
            TesseraTheme.Recipes.screen.style(sizeClass: .compact).background?.color.ignoresSafeArea()
            TreeView(tree: model.runtime.tree)
        }
        .overlay(alignment: .top) { TreeDiagnostics(host: model.runtime.host) }
        // A link to one of the app's own pages opens in the app; any other URL with the system.
        .environment(\.openURL, OpenURLAction { url in
            guard let path = AppLinks.path(of: url) else { return .systemAction }
            model.openPath(path)
            return .handled
        })
        .id(ObjectIdentifier(model.runtime))
        .task(id: ObjectIdentifier(model.runtime)) { model.runtime.start() }
        .onAppear { LaunchMarks.mark("appear") }
    }
}

/// Which URLs are the app's own pages: a bare path (`/acme/chat/c1`), a deep link
/// (`hazelchat:///acme/chat/c1`), or a page of the install's web app, by its path and query.
enum AppLinks {
    static let scheme = "hazelchat"

    static func path(of url: URL) -> String? {
        let isRelative = url.scheme == nil && url.host == nil
        let isDeepLink = url.scheme == scheme
        let isOwn = url.host == AppOrigin.current.host && url.scheme == "https"
        guard isRelative || isDeepLink || isOwn else { return nil }
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: true) else { return nil }
        let path = components.percentEncodedPath.isEmpty ? "/" : components.percentEncodedPath
        guard path.hasPrefix("/") else { return nil }
        return components.percentEncodedQuery.map { "\(path)?\($0)" } ?? path
    }
}
