import Foundation

extension PushPayload {
    /// The body as it reached the app (`UNNotificationContent.userInfo`); nil when it is not one of
    /// the API's pushes.
    public init?(userInfo: [AnyHashable: Any]) {
        guard let payload = Self.decode(PushPayload.self, userInfo) else { return nil }
        self = payload
    }

    static func decode<T: Decodable>(_ type: T.Type, _ object: Any?) -> T? {
        guard let object, JSONSerialization.isValidJSONObject(object),
              let data = try? JSONSerialization.data(withJSONObject: object)
        else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }
}

extension PushPayload.Hazel {
    /// The app's part of a notification's `userInfo` (`hazel`): an API push's, or a local alert's
    /// the app wrote in the same shape (a reply that failed).
    public init?(userInfo: [AnyHashable: Any]) {
        guard let hazel = PushPayload.decode(PushPayload.Hazel.self, userInfo["hazel"]) else { return nil }
        self = hazel
    }

    /// As a notification's `userInfo`, for a local alert in the API's shape.
    public var userInfo: [AnyHashable: Any] {
        guard let data = try? JSONEncoder().encode(self),
              let object = try? JSONSerialization.jsonObject(with: data)
        else { return [:] }
        return ["hazel": object]
    }
}
