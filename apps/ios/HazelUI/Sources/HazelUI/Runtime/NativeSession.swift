import Foundation
import JavaScriptCore
import Network
import Security
import UIKit

/// The session's one keychain record (`@hazel/auth/desktop`'s vault JSON). JS reads and writes it
/// (`packages/client-data/src/platform/jsc/session.ts`); the app's push actions read its credential
/// to call the API without the script (`NativeVault.sessionCredential`, `Shared/PushNotifications.swift`).
///
/// A session the API refuses (a 401 on the token exchange) is the script's to act on: its
/// `onSessionRejected` listener signs out (`apps/ios/script/entry.ts`); `rejected` only logs it.
public final class NativeSession: @unchecked Sendable {
    func object(in context: JSContext) -> JSValue {
        let read: @convention(block) () -> Any = { NativeVault.read() ?? NSNull() }
        let write: @convention(block) (String) -> Bool = { record in NativeVault.write(record) }
        let clear: @convention(block) () -> Void = { NativeVault.clear() }
        let rejected: @convention(block) () -> Void = {
            NativePlatform.log.log("[session] the API refused the session")
        }
        let object = JSValue(newObjectIn: context)!
        object.setObject(read, forKeyedSubscript: "read" as NSString)
        object.setObject(write, forKeyedSubscript: "write" as NSString)
        object.setObject(clear, forKeyedSubscript: "clear" as NSString)
        object.setObject(rejected, forKeyedSubscript: "rejected" as NSString)
        return object
    }
}

/// The keychain item, readable after first unlock on this device only. A simulator build signed
/// without entitlements cannot use the keychain (`errSecMissingEntitlement`); it keeps the record in
/// `UserDefaults` instead.
public enum NativeVault {
    private static let fallbackKey = "sh.hazel.auth.session"
    private static var query: [CFString: Any] { [
        kSecClass: kSecClassGenericPassword,
        kSecAttrService: "sh.hazel.auth",
        kSecAttrAccount: "session",
    ] }

    public static func read() -> String? {
        var lookup = query
        lookup[kSecReturnData] = true
        lookup[kSecMatchLimit] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary, &result)
        if status == errSecSuccess, let data = result as? Data { return String(decoding: data, as: UTF8.self) }
        return usesFallback(status) ? UserDefaults.standard.string(forKey: fallbackKey) : nil
    }

    @discardableResult
    public static func write(_ record: String) -> Bool {
        let data = Data(record.utf8)
        let status = SecItemUpdate(query as CFDictionary, [kSecValueData: data] as CFDictionary)
        if status == errSecSuccess { return true }
        if status == errSecItemNotFound {
            var add = query
            add[kSecValueData] = data
            add[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            let added = SecItemAdd(add as CFDictionary, nil)
            if added == errSecSuccess { return true }
            if !usesFallback(added) {
                NativePlatform.log.error("[session] keychain write failed: \(added)")
                return false
            }
        } else if !usesFallback(status) {
            NativePlatform.log.error("[session] keychain update failed: \(status)")
            return false
        }
        UserDefaults.standard.set(record, forKey: fallbackKey)
        return true
    }

    public static func clear() {
        SecItemDelete(query as CFDictionary)
        UserDefaults.standard.removeObject(forKey: fallbackKey)
    }

    private static func usesFallback(_ status: OSStatus) -> Bool {
        #if targetEnvironment(simulator)
        return status == errSecMissingEntitlement || status == errSecItemNotFound
        #else
        return false
        #endif
    }
}

/// `Connectivity` over `NWPathMonitor`: `onOnline` listeners hear each return to a satisfied path, as
/// the web's `online` event; `onActive` listeners hear each return to the foreground
/// (`didBecomeActiveNotification`), where the sync sockets check themselves at once, since iOS may
/// have closed them while the app was suspended without them noticing.
final class NativeConnectivity: @unchecked Sendable {
    private enum Signal { case online, active }

    private let pump: JSCallbackPump
    private let monitor = NWPathMonitor()
    private let lock = NSLock()
    private var listeners: [Int: (signal: Signal, callback: JSCallback)] = [:]
    private var nextId = 1
    private var satisfied: Bool?
    private var activeObserver: (any NSObjectProtocol)?

    init(pump: JSCallbackPump) {
        self.pump = pump
        monitor.pathUpdateHandler = { [weak self] path in self?.update(path.status == .satisfied) }
        monitor.start(queue: DispatchQueue(label: "sh.hazel.platform.connectivity"))
        activeObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification,
            object: nil,
            queue: nil
        ) { [weak self] _ in self?.becameActive() }
    }

    deinit {
        monitor.cancel()
        if let activeObserver { NotificationCenter.default.removeObserver(activeObserver) }
    }

    func object(in context: JSContext) -> JSValue {
        let on: @convention(block) (JSValue) -> Int = { [weak self] listener in
            guard let self else { return 0 }
            return self.add(.online, JSCallback(listener, pump: self.pump))
        }
        let onActive: @convention(block) (JSValue) -> Int = { [weak self] listener in
            guard let self else { return 0 }
            return self.add(.active, JSCallback(listener, pump: self.pump))
        }
        let off: @convention(block) (Int) -> Void = { [weak self] id in self?.remove(id) }
        let object = JSValue(newObjectIn: context)!
        object.setObject(on, forKeyedSubscript: "onOnline" as NSString)
        object.setObject(onActive, forKeyedSubscript: "onActive" as NSString)
        object.setObject(off, forKeyedSubscript: "off" as NSString)
        return object
    }

    private func update(_ now: Bool) {
        lock.lock()
        let wasOffline = satisfied == false
        satisfied = now
        let toCall = now && wasOffline ? callbacks(.online) : []
        lock.unlock()
        if !toCall.isEmpty { NativePlatform.log.log("[platform] network back, \(toCall.count) listeners") }
        for listener in toCall { listener.call([]) }
    }

    private func becameActive() {
        lock.lock()
        let toCall = callbacks(.active)
        lock.unlock()
        if !toCall.isEmpty { NativePlatform.log.log("[platform] app active, \(toCall.count) listeners") }
        for listener in toCall { listener.call([]) }
    }

    /// Under `lock`.
    private func callbacks(_ signal: Signal) -> [JSCallback] {
        listeners.values.filter { $0.signal == signal }.map(\.callback)
    }

    private func add(_ signal: Signal, _ listener: JSCallback) -> Int {
        lock.lock()
        defer { lock.unlock() }
        let id = nextId
        nextId += 1
        listeners[id] = (signal, listener)
        return id
    }

    private func remove(_ id: Int) {
        lock.lock()
        listeners[id] = nil
        lock.unlock()
    }
}

/// `Clipboard.write`: `UIPasteboard`, set on the main queue (the JS thread never waits for it).
enum NativeClipboard {
    static func object(in context: JSContext, pump: JSCallbackPump) -> JSValue {
        let write: @convention(block) (String) -> Bool = { text in
            DispatchQueue.main.async { UIPasteboard.general.string = text }
            return true
        }
        let object = JSValue(newObjectIn: context)!
        let image: @convention(block) (String, JSValue) -> Void = { raw, completion in
            let done = JSCallback(completion, pump: pump)
            guard let url = URL(string: raw), ["http", "https"].contains(url.scheme?.lowercased() ?? "") else {
                done.call([false])
                return
            }
            URLSession.shared.dataTask(with: url) { data, response, _ in
                guard let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode),
                      let data, let decoded = UIImage(data: data) else { done.call([false]); return }
                DispatchQueue.main.async {
                    UIPasteboard.general.image = decoded
                    done.call([UIPasteboard.general.hasImages])
                }
            }.resume()
        }
        object.setObject(image, forKeyedSubscript: "writeImage" as NSString)
        object.setObject(write, forKeyedSubscript: "write" as NSString)
        return object
    }
}
