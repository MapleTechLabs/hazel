import HazelUI
import os
import SwiftUI
import WebKit

/// The `HtmlRender` extension (`packages/ui/src/extensions/HtmlRender.ts`): a bot's HTML page under
/// its message, as the web's `chat/html-render-extension.ts` frames it. The page is the api's signed
/// URL in its own web view, with no cookies or storage of the app's (a non-persistent data store), and
/// it may not navigate anywhere after it loaded.
///
/// The page's bootstrap (`@hazel/domain/html-render`) talks to `window.parent` over `postMessage`. A
/// web view's page has no parent, so a script that runs first gives it one that posts to this side:
/// the page's height (`size-changed`), the links it asks to open (`open-link`) and, fullscreen, its
/// ask to leave (`request-display-mode`). The theme goes in the URL's fragment, as on the web.
@MainActor
enum HtmlRenders {
    static let log = Logger(subsystem: "sh.hazel.app", category: "html-render")

    static func register() {
        HazelExtensions.register("HtmlRender", props: HtmlRenderProps.self, events: ["openLink", "fullscreen", "leaveFullscreen"]) { props, send in
            HtmlRenderView(props: props, send: send)
        }
    }
}

struct HtmlRenderProps: Decodable, Equatable {
    let src: String?
    let title: String
    let height: Double
    let failed: Bool
    let mode: String

    var fullscreen: Bool { mode == "fullscreen" }
}

// MARK: - the frame's heights (`@hazel/domain/html-render`, `web/src/chat/html-render.ts`)

enum HtmlRenderSize {
    static let minHeight: CGFloat = 80
    static let maxHeight: CGFloat = 2000
    static let maxFitHeight: CGFloat = 20_000
    /// Inline frames taller than this show "Show more".
    static let inlineMaxHeight: CGFloat = 600

    /// The frame's height before the page reported its own.
    static func clamped(_ height: Double) -> CGFloat {
        min(maxHeight, max(minHeight, CGFloat(height).rounded()))
    }

    /// The frame's height once the page reported `content`.
    static func fit(_ content: CGFloat) -> CGFloat {
        min(maxFitHeight, max(minHeight, content.rounded(.up)))
    }
}

// MARK: - the view

struct HtmlRenderView: View {
    let props: HtmlRenderProps
    let send: HazelExtensions.Send
    @Environment(\.colorScheme) private var scheme
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @State private var page = HtmlRenderPage()
    @State private var expanded = false

    var body: some View {
        if props.fullscreen { fullscreen } else { inline }
    }

    /// No URL could be had, or the page at it did not load.
    private var failed: Bool { props.failed || page.failed }

    /// The frame's own words (its status, its controls): the theme's muted caption.
    private func caption(strong: Bool = false) -> HazelStyle {
        HazelControlStyles.text.style(
            options: ["role": "caption", "tone": "muted"], flags: strong ? ["strong"] : [],
            sizeClass: TesseraTheme.SizeClass(horizontalSizeClass))
    }

    private var inline: some View {
        // A page that could not load takes only the room its "Unable to load" needs.
        let fitted = failed ? HtmlRenderSize.minHeight
            : page.contentHeight.map(HtmlRenderSize.fit) ?? HtmlRenderSize.clamped(props.height)
        let tall = fitted > HtmlRenderSize.inlineMaxHeight
        let shown = tall && !expanded ? HtmlRenderSize.inlineMaxHeight : fitted
        return VStack(alignment: .leading, spacing: TesseraTheme.space("1")) {
            ZStack(alignment: .top) {
                if let src = props.src, !props.failed {
                    HtmlRenderFrame(page: page, src: src, fullscreen: false, dark: scheme == .dark, send: send)
                        .frame(height: fitted)
                        .opacity(page.loaded ? 1 : 0)
                        .accessibilityLabel(props.title)
                }
                status
            }
            .frame(height: shown, alignment: .top)
            .frame(maxWidth: .infinity)
            .clipped()
            .mask {
                LinearGradient(
                    stops: tall && !expanded
                        ? [.init(color: .black, location: 0), .init(color: .black, location: max(0, 1 - 64 / shown)), .init(color: .clear, location: 1)]
                        : [.init(color: .black, location: 0), .init(color: .black, location: 1)],
                    startPoint: .top, endPoint: .bottom
                )
            }
            if props.src != nil, !failed {
                HStack(spacing: TesseraTheme.space("3")) {
                    if tall { control(expanded ? "Show less" : "Show more") { expanded.toggle() } }
                    control("Full screen") { send("fullscreen", .object([:])) }
                }
                .padding(.leading, TesseraTheme.space("2"))
            }
        }
        .padding(.bottom, TesseraTheme.space("2"))
    }

    private var fullscreen: some View {
        ZStack {
            if let src = props.src, !props.failed {
                HtmlRenderFrame(page: page, src: src, fullscreen: true, dark: scheme == .dark, send: send)
                    .opacity(page.loaded ? 1 : 0)
                    .accessibilityLabel(props.title)
            }
            if failed || !page.loaded {
                Text(failed ? "Unable to load \(props.title)" : "Loading…")
                    .hzText(caption(), TesseraTheme.SizeClass(horizontalSizeClass))
            }
        }
        .frame(maxWidth: .infinity, minHeight: 320, maxHeight: .infinity)
    }

    /// The skeleton while the page loads, or why it could not.
    @ViewBuilder private var status: some View {
        if failed {
            Text("Unable to load \(props.title)")
                .hzText(caption(), TesseraTheme.SizeClass(horizontalSizeClass))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(TesseraTheme.resolvedColor(TesseraTheme.Colors.muted).color, in: RoundedRectangle(cornerRadius: TesseraTheme.resolvedRadius("lg"), style: .continuous))
        } else if !page.loaded {
            RoundedRectangle(cornerRadius: TesseraTheme.resolvedRadius("lg"), style: .continuous)
                .fill(TesseraTheme.resolvedColor(TesseraTheme.Colors.muted).color)
                .accessibilityHidden(true)
        }
    }

    private func control(_ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .hzText(caption(strong: true), TesseraTheme.SizeClass(horizontalSizeClass))
                .frame(minHeight: TesseraTheme.space("8"))
                .hzHitTarget()
        }
        .buttonStyle(.plain)
    }
}

// MARK: - the page

/// One frame's page: its web view, kept across SwiftUI updates so a fresh URL for the same render
/// never reloads it, and what the page told us.
@MainActor
@Observable
final class HtmlRenderPage {
    /// Where the page's one load is. `failed`: the page itself did not load (the network, an
    /// expired URL), shown as a failed URL is; it is final, nothing after it shows the page.
    enum LoadState { case loading, loaded, failed }

    private(set) var contentHeight: CGFloat?
    private(set) var load: LoadState = .loading
    var loaded: Bool { load == .loaded }
    var failed: Bool { load == .failed }
    @ObservationIgnored private(set) var webView: WKWebView?
    @ObservationIgnored private var bridge: HtmlRenderBridge?
    /// The appearance the app has, and the one the page shows (its URL's, then each swap that landed).
    @ObservationIgnored private var wanted: Bool?
    @ObservationIgnored private var shown: Bool?
    @ObservationIgnored private var swapping = false

    func webView(src: String, fullscreen: Bool, dark: Bool, send: @escaping HazelExtensions.Send) -> WKWebView {
        bridge?.send = send
        if let webView {
            theme(dark: dark)
            return webView
        }
        let bridge = HtmlRenderBridge(page: self, send: send)
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.allowsInlineMediaPlayback = true
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        let content = configuration.userContentController
        content.addUserScript(WKUserScript(source: HtmlRenderBridge.parentScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        content.add(WeakScriptHandler(bridge), name: HtmlRenderBridge.handler)
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        // Inline, the frame is as tall as the page: the list scrolls, not the page.
        webView.scrollView.isScrollEnabled = fullscreen
        webView.scrollView.bounces = fullscreen
        webView.navigationDelegate = bridge
        webView.uiDelegate = bridge
        webView.isInspectable = true
        let tap = UITapGestureRecognizer(target: bridge, action: #selector(HtmlRenderBridge.tapped))
        tap.cancelsTouchesInView = false
        tap.delegate = bridge
        webView.addGestureRecognizer(tap)
        self.webView = webView
        self.bridge = bridge
        wanted = dark
        shown = dark
        if let url = URL(string: HtmlRenderTheme.frameSrc(src, dark: dark, fullscreen: fullscreen)) {
            webView.load(URLRequest(url: url))
        } else {
            HtmlRenders.log.error("not a URL: \(src, privacy: .private)")
        }
        return webView
    }

    /// The app's appearance changed under the page: its theme rule is swapped in place.
    private func theme(dark: Bool) {
        wanted = dark
        syncTheme()
    }

    /// Swaps the page's theme to the app's when they differ. A page still loading has no stylesheet
    /// to swap yet: the change stays pending, and the page's first report or its load tries again.
    private func syncTheme() {
        guard let webView, let target = wanted, target != shown, !swapping else { return }
        swapping = true
        webView.callAsyncJavaScript(
            HtmlRenderTheme.swapScript, arguments: ["rule": HtmlRenderTheme.rootRule(dark: target)],
            in: nil, in: .defaultClient
        ) { [weak self] result in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.swapping = false
                if case let .success(value) = result, (value as? Bool) == true { self.shown = target }
                // Only a newer appearance retries now; a missing stylesheet waits for the page.
                if self.wanted != target { self.syncTheme() }
            }
        }
    }

    fileprivate func reported(height: CGFloat) {
        guard load != .failed else { return }
        contentHeight = height
        load = .loaded
        syncTheme()
    }

    fileprivate func finished() {
        guard load != .failed else { return }
        load = .loaded
        syncTheme()
    }

    fileprivate func failedToLoad() { load = .failed }
}

struct HtmlRenderFrame: UIViewRepresentable {
    let page: HtmlRenderPage
    let src: String
    let fullscreen: Bool
    let dark: Bool
    let send: HazelExtensions.Send

    func makeUIView(context: Context) -> UIView {
        let container = UIView()
        container.backgroundColor = .clear
        let webView = page.webView(src: src, fullscreen: fullscreen, dark: dark, send: send)
        webView.frame = container.bounds
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        container.addSubview(webView)
        return container
    }

    func updateUIView(_ container: UIView, context: Context) {
        _ = page.webView(src: src, fullscreen: fullscreen, dark: dark, send: send)
    }
}

// MARK: - the page's side

/// What the page posts, its navigation, and the taps that let it open a link.
@MainActor
final class HtmlRenderBridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, UIGestureRecognizerDelegate {
    static let handler = "hazelHtmlRender"

    /// Runs before the page: a `window.parent` whose `postMessage` reaches the app, so the
    /// bootstrap reports as it does in a frame. Only plain JSON crosses.
    static let parentScript = """
    (function(){var h=window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.\(handler);if(!h||window.parent!==window)return;var p={postMessage:function(m){try{h.postMessage(JSON.parse(JSON.stringify(m)))}catch(e){}}};try{Object.defineProperty(window,"parent",{configurable:false,get:function(){return p}})}catch(e){try{window.parent=p}catch(x){}}})();
    """

    weak var page: HtmlRenderPage?
    var send: HazelExtensions.Send
    private var navigated = false
    /// When the reader last tapped the page: a link it asks to open must follow one.
    private var lastTap: Date?

    init(page: HtmlRenderPage, send: @escaping HazelExtensions.Send) {
        self.page = page
        self.send = send
    }

    @objc func tapped() { lastTap = Date() }

    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], body["jsonrpc"] as? String == "2.0",
              let method = body["method"] as? String else { return }
        let params = body["params"] as? [String: Any]
        switch method {
        case "ui/notifications/size-changed":
            guard let height = (params?["height"] as? NSNumber)?.doubleValue, height.isFinite, height > 0 else { return }
            page?.reported(height: CGFloat(height))
        case "ui/open-link":
            // The page's own click handler asks for http(s) only; a page that asks unprompted is not
            // heard: one link per tap, within a moment of it.
            guard let url = params?["url"] as? String, url.range(of: "^https?://", options: [.regularExpression, .caseInsensitive]) != nil,
                  let tap = lastTap, Date().timeIntervalSince(tap) < 1.5 else { return }
            lastTap = nil
            send("openLink", .object(["url": .string(url)]))
        case "ui/request-display-mode":
            if params?["mode"] as? String == "inline" { send("leaveFullscreen", .object([:])) }
        default:
            break
        }
    }

    /// The page loads once, its signed URL; it never goes anywhere after.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard action.targetFrame?.isMainFrame == true, !navigated else { return .cancel }
        navigated = true
        return .allow
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // A page whose bootstrap never reports (an old one) still shows once loaded.
        page?.finished()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
        HtmlRenders.log.error("load failed: \(error.localizedDescription, privacy: .public)")
        page?.failedToLoad()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
        HtmlRenders.log.error("load failed: \(error.localizedDescription, privacy: .public)")
        page?.failedToLoad()
    }

    /// `target=_blank` and `window.open`: no new web views.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        nil
    }
}

/// The content controller keeps its handlers: through this, the page's bridge can still go away.
private final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: (any WKScriptMessageHandler)?

    init(_ target: any WKScriptMessageHandler) { self.target = target }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}

// MARK: - theme

/// The page's theme from the app's tokens (`themeFromTokens` on the web), for its URL fragment.
enum HtmlRenderTheme {
    private typealias C = TesseraTheme.Colors

    private static let tokenKeys: [(String, String)] = [
        ("--background", C.bg), ("--foreground", C.fg),
        ("--muted", C.muted), ("--muted-foreground", C.muted_fg),
        ("--card", C.overlay), ("--card-foreground", C.overlay_fg),
        ("--border", C.border), ("--ring", C.ring),
        ("--primary", C.primary), ("--primary-foreground", C.primary_fg),
        ("--secondary", C.secondary), ("--secondary-foreground", C.secondary_fg),
        ("--accent", C.primary), ("--accent-foreground", C.primary_fg),
        ("--destructive", C.danger), ("--destructive-foreground", C.danger_fg),
        ("--warning", C.warning), ("--warning-foreground", C.warning_fg),
        ("--success", C.success), ("--success-foreground", C.success_fg),
        ("--code-background", C.muted), ("--code-foreground", C.secondary_fg),
    ]

    /// The web's chart colors (`HTML_RENDER_DEFAULT_THEMES`): the app has no chart tokens of its own.
    private static let charts: [Bool: [String]] = [
        false: ["#6938ef", "#0d9488", "#d97706", "#e11d48", "#65a30d"],
        true: ["#9b8afb", "#2dd4bf", "#fbbf24", "#fb7185", "#a3e635"],
    ]

    static let fontSans = #"Inter, "Inter Variable", ui-sans-serif, system-ui, -apple-system, sans-serif, "Apple Color Emoji""#
    static let fontMono = #""Geist Mono", ui-monospace, "SF Mono", "SFMono-Regular", Menlo, monospace"#

    private static func css(_ c: TesseraTheme.RGBA) -> String {
        let n = { (v: Float) in String(format: "%.4f", Double(v)) }
        return "color(srgb \(n(c.r)) \(n(c.g)) \(n(c.b)) / \(n(c.a)))"
    }

    static func variables(dark: Bool) -> [(String, String)] {
        var out = tokenKeys.map { name, key in
            let resolved = TesseraTheme.resolvedColor(key)
            return (name, css(dark ? resolved.dark : resolved.light))
        }
        for (i, hex) in (charts[dark] ?? []).enumerated() { out.append(("--chart-\(i + 1)", hex)) }
        out.append(("--radius", "\(Int(TesseraTheme.resolvedRadius("lg")))px"))
        out.append(("--font-sans", fontSans))
        out.append(("--font-mono", fontMono))
        return out
    }

    /// `#hazel-theme=<theme JSON>&hazel-display=<mode>` (`htmlRenderThemeFragment`).
    static func frameSrc(_ url: String, dark: Bool, fullscreen: Bool) -> String {
        let variables = Dictionary(uniqueKeysWithValues: variables(dark: dark))
        let theme: [String: Any] = ["appearance": dark ? "dark" : "light", "variables": variables]
        let json = (try? JSONSerialization.data(withJSONObject: theme, options: [.sortedKeys])).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        // `encodeURIComponent`'s set.
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")
        let encoded = json.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
        let base = url.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? url
        return "\(base)#hazel-theme=\(encoded)&hazel-display=\(fullscreen ? "fullscreen" : "inline")"
    }

    /// The bootstrap's `:root` rule for the theme, as it writes it.
    static func rootRule(dark: Bool) -> String {
        let body = variables(dark: dark).map { "\($0.0):\($0.1.replacingOccurrences(of: "[;{}<>]", with: "", options: .regularExpression));" }.joined()
        return ":root{color-scheme:\(dark ? "dark" : "light");\(body)}"
    }

    /// Replaces the first rule of the bootstrap's stylesheet (the theme's `:root`) with `rule`.
    static let swapScript = """
    var s = document.getElementById("hazel-theme");
    if (!s) return false;
    s.textContent = rule + s.textContent.replace(/^:root\\{[^}]*\\}/, "");
    return true;
    """
}
