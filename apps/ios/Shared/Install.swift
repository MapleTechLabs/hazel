import Foundation

/// The web app of the install the app talks to: the chosen one (`ChosenServer`), else Hazel's. Its
/// links open in the app (`HazelApp.openURL`), and the script's install is read from it (`AppRuntime`).
enum AppOrigin {
    /// Hazel's own web app, the default install.
    static let hazel = URL(string: "https://app.hazel.sh")!
    static var current: URL { ChosenServer.appOrigin ?? hazel }
}

/// The install the user chose on the sign-in screen (`__native.shell.setServer`): its discovery
/// document (`/.well-known/hazel.json`), kept across launches. None: Hazel's own.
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
