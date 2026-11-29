import AuthenticationServices
import Security
import UIKit
import WebKit

/// What the page asks of the shell for signing in (`web/host.ts`, the desktop sign-in's host APIs):
/// the keychain vault that keeps the session, the auth API's requests (made here: its native mode
/// refuses a browser's), and the system sign-in sheet, whose callback goes back to the page.
@MainActor
final class HostBridge: NSObject, WKScriptMessageHandlerWithReply {
    /// The app the hosted sign-in page hands back to (`nativeClient.returnUrl`).
    static let callbackScheme = "com.hazel.native"
    /// Hazel's own web app, the default install.
    nonisolated static let hazelOrigin = URL(string: "https://app.hazel.sh")!
    /// The web app of the install the app talks to (`ChosenServer`, else Hazel's): its sign-in
    /// pages open in the sign-in sheet, the rest in the page itself.
    nonisolated static var appOrigin: URL { ChosenServer.appOrigin ?? hazelOrigin }
    /// The origin the page runs on: the chosen install's web app, so its API's CORS (`FRONTEND_URL`)
    /// takes the page; else the build's (`HazelPageOrigin`): Hazel's, or for an offline build
    /// (`OFFLINE=1 build.sh`) an http one, so the fixture's local HTML renders frame in it as real
    /// ones do.
    nonisolated static var pageOrigin: URL {
        ChosenServer.appOrigin
            ?? (Bundle.main.object(forInfoDictionaryKey: "HazelPageOrigin") as? String)
            .flatMap { $0.isEmpty ? nil : URL(string: $0) } ?? hazelOrigin
    }

    weak var webView: WKWebView?
    private var signIn: ASWebAuthenticationSession?
    private let presentation = SheetAnchor()
    /// The auth API's requests: no cookies, no cache, no redirects followed.
    private lazy var session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 30
        return URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }()

    nonisolated func userContentController(
        _ controller: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        guard let body = message.body as? [String: Any], let command = body["command"] as? String else {
            Task { @MainActor in replyHandler(["error": "bad request"], nil) }
            return
        }
        let args = body["args"] as? [String: Any] ?? [:]
        let record = args["record"] as? String
        let url = args["url"] as? String
        let request = args["request"] as? [String: Any]
        let method = request?["method"] as? String ?? "GET"
        let requestURL = request?["url"] as? String
        let headers = request?["headers"] as? [[String]] ?? []
        let requestBody = request?["body"] as? String
        let api = args["api"] as? String
        let userId = args["userId"] as? String
        Task { @MainActor in
            switch command {
            case "auth_vault_read":
                replyHandler(["value": Vault.read() as Any], nil)
            case "auth_vault_write":
                guard let record else { return replyHandler(["error": "no record"], nil) }
                replyHandler(Vault.write(record) ? ["value": NSNull()] : ["error": "storage"], nil)
            case "auth_http":
                guard let requestURL, let target = URL(string: requestURL) else {
                    return replyHandler(["error": "bad url"], nil)
                }
                var outgoing = URLRequest(url: target)
                outgoing.httpMethod = method
                for pair in headers where pair.count == 2 { outgoing.setValue(pair[1], forHTTPHeaderField: pair[0]) }
                outgoing.httpBody = requestBody.map { Data($0.utf8) }
                do {
                    let (data, response) = try await session.data(for: outgoing)
                    let http = response as? HTTPURLResponse
                    let fields = (http?.allHeaderFields ?? [:]).compactMap { key, value -> [String]? in
                        guard let key = key as? String else { return nil }
                        return [key, "\(value)"]
                    }
                    replyHandler([
                        "value": [
                            "status": http?.statusCode ?? 0,
                            "headers": fields,
                            "body": String(decoding: data, as: UTF8.self),
                        ],
                    ], nil)
                } catch {
                    replyHandler(["error": error.localizedDescription], nil)
                }
            case "server_set":
                // Another install (or Hazel's again, `null`): kept, then the page starts over on its
                // origin. The page has already signed out and emptied the vault (`server-switch.ts`).
                ChosenServer.set(args["server"] as? String)
                replyHandler(["value": NSNull()], nil)
                (webView?.navigationDelegate as? PageNavigation)?.loadBundledPage(at: Self.pageOrigin)
            case "push_register":
                // The page's user signed in: the one push owner registers the device (`web/push.ts`).
                guard let api, let userId else { return replyHandler(["error": "no api or user"], nil) }
                do {
                    replyHandler(["value": try await PushCenter.shared.signedIn(api: api, userId: userId)], nil)
                } catch {
                    replyHandler(["error": error.localizedDescription], nil)
                }
            case "push_forget":
                await PushCenter.shared.signOut()
                replyHandler(["value": NSNull()], nil)
            case "open_url":
                guard let url, let target = URL(string: url) else { return replyHandler(["error": "bad url"], nil) }
                open(target)
                replyHandler(["value": NSNull()], nil)
            default:
                replyHandler(["error": "unknown command \(command)"], nil)
            }
        }
    }

    /// The web app's sign-in page in the system's sign-in sheet (the browser's own session, so a
    /// signed-in browser needs no new sign-in); anything else in the browser.
    func open(_ url: URL) {
        guard url.host == Self.appOrigin.host, url.path.hasPrefix("/auth") else {
            UIApplication.shared.open(url)
            return
        }
        signIn?.cancel()
        let session = ASWebAuthenticationSession(url: url, callback: .customScheme(Self.callbackScheme)) {
            [weak self] callback, _ in
            // A cancelled sheet hands nothing back; the page's sign-in times out or is started again.
            guard let callback else { return }
            Task { @MainActor in self?.deliver(callback) }
        }
        session.presentationContextProvider = presentation
        signIn = session
        session.start()
    }

    private func deliver(_ callback: URL) {
        let data = try! JSONSerialization.data(withJSONObject: [callback.absoluteString])
        let argument = String(String(decoding: data, as: UTF8.self).dropFirst().dropLast())
        webView?.evaluateJavaScript("window.__hazelOpenUrl?.(\(argument))", completionHandler: nil)
    }
}

/// The sign-in sheet's window: the app's key window.
private final class SheetAnchor: NSObject, ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            UIApplication.shared.connectedScenes
                .compactMap { ($0 as? UIWindowScene)?.keyWindow }
                .first ?? ASPresentationAnchor()
        }
    }
}

/// A redirect is answered as it is, never followed (as a browser fetch with `redirect: "error"`).
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        nil
    }
}

/// The install the user chose on the sign-in page (`server_set`): its discovery document
/// (`/.well-known/hazel.json`) as the page handed it, kept across launches and handed back to every
/// page load (`window.__hazelServer`, `PageNavigation.loadBundledPage`). None: Hazel's own.
enum ChosenServer {
    private static let key = "sh.hazel.server"

    /// The document, when it names an https web app.
    static var document: String? {
        guard let document = UserDefaults.standard.string(forKey: key), origin(of: document) != nil else { return nil }
        return document
    }

    /// The chosen install's web app origin.
    static var appOrigin: URL? {
        UserDefaults.standard.string(forKey: key).flatMap(origin(of:))
    }

    /// The chosen install's API base URL and uploads base, from its document (https only).
    static var apiURL: String? { document.flatMap { https(field: "api", of: $0) } }
    static var cdnURL: String? { document.flatMap { https(field: "cdn", of: $0) } }

    private static func https(field: String, of document: String) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: Data(document.utf8)) as? [String: Any],
              let value = object[field] as? String, let url = URL(string: value), url.scheme == "https"
        else { return nil }
        return value.hasSuffix("/") ? String(value.dropLast()) : value
    }

    static func set(_ document: String?) {
        if let document, origin(of: document) != nil {
            UserDefaults.standard.set(document, forKey: key)
        } else {
            UserDefaults.standard.removeObject(forKey: key)
        }
    }

    private static func origin(of document: String) -> URL? {
        guard let object = try? JSONSerialization.jsonObject(with: Data(document.utf8)) as? [String: Any],
              let app = (object["app"] as? String).flatMap(URLComponents.init(string:)),
              app.scheme == "https", let host = app.host, !host.isEmpty, app.user == nil, app.password == nil
        else { return nil }
        var origin = URLComponents()
        origin.scheme = "https"
        origin.host = host
        origin.port = app.port
        return origin.url
    }
}

/// The session's one keychain record (`@hazel/auth/desktop`'s vault): JSON the shell only reads for
/// a push's actions, which call the API as the signed-in user (`Vault.sessionCredential`).
enum Vault {
    private static var query: [CFString: Any] { [
        kSecClass: kSecClassGenericPassword,
        kSecAttrService: "sh.hazel.auth",
        kSecAttrAccount: "session",
    ] }

    static func read() -> String? {
        #if targetEnvironment(simulator)
        // The simulator's keychain refuses an app signed without entitlements (`run.sh` signs none).
        return UserDefaults.standard.string(forKey: "sh.hazel.auth.session")
        #endif
        var lookup = query
        lookup[kSecReturnData] = true
        lookup[kSecMatchLimit] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(lookup as CFDictionary, &result) == errSecSuccess, let data = result as? Data else {
            return nil
        }
        return String(decoding: data, as: UTF8.self)
    }

    static func write(_ record: String) -> Bool {
        #if targetEnvironment(simulator)
        UserDefaults.standard.set(record, forKey: "sh.hazel.auth.session")
        return true
        #endif
        let data = Data(record.utf8)
        let update: [CFString: Any] = [kSecValueData: data]
        let status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecSuccess { return true }
        guard status == errSecItemNotFound else {
            NSLog("[host] vault write failed: %d", status)
            return false
        }
        var add = query
        add[kSecValueData] = data
        add[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let added = SecItemAdd(add as CFDictionary, nil)
        if added != errSecSuccess { NSLog("[host] vault write failed: %d (update %d)", added, status) }
        return added == errSecSuccess
    }
}

/// Where the page may go. It is the app, so it never leaves: a load of the web app's own pages (a
/// reload, a sign-in redirect) loads the bundled page there instead, and any other page opens in
/// the browser.
@MainActor
final class PageNavigation: NSObject, WKNavigationDelegate, WKUIDelegate {
    /// The web view this delegate steers (each page has its own delegate).
    weak var webView: WKWebView?
    /// This web view's next navigation is the bundled page itself (`loadBundledPage`). Per view:
    /// several pages load at once, and one's flag must not let another's navigation through.
    private var isLoadingPage = false

    /// The bundled page at `url` on the web app's origin: its own origin is the web app's, so the
    /// API's CORS and the sign-in flow take it, while every file comes from the bundle (`hazel://`).
    /// A chosen install (`ChosenServer`) is handed to the page before its scripts run.
    func loadBundledPage(at url: URL) {
        guard let webView else { return }
        let index = Bundle.main.resourceURL!.appendingPathComponent("web/index.html")
        guard var html = try? String(contentsOf: index, encoding: .utf8) else { return }
        if let server = ChosenServer.document, let head = html.range(of: "<head>") {
            // JSON is a script literal; `<` escaped so nothing in it can close the tag.
            let literal = server.replacingOccurrences(of: "<", with: "\\u003c")
            html.insert(contentsOf: "<script>window.__hazelServer=\(literal)</script>", at: head.upperBound)
        }
        isLoadingPage = true
        webView.loadHTMLString(html, baseURL: url)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
        guard action.targetFrame?.isMainFrame == true, let url = action.request.url else {
            return decisionHandler(.allow)
        }
        if isLoadingPage {
            isLoadingPage = false
            return decisionHandler(.allow)
        }
        switch url.scheme {
        case "http", "https":
            decisionHandler(.cancel)
            if url.host == HostBridge.pageOrigin.host { loadBundledPage(at: url) } else { UIApplication.shared.open(url) }
        case SchemeHandler.scheme, "about", "data", "blob":
            decisionHandler(.allow)
        default:
            // mailto:, tel:, other apps.
            decisionHandler(.cancel)
            UIApplication.shared.open(url)
        }
    }

    /// `target="_blank"` and `window.open`: the browser.
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = action.request.url { UIApplication.shared.open(url) }
        return nil
    }
}
