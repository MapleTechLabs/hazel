// The app's Notification Service Extension: a push from a person (`hazel.sender`, sent with
// `mutable-content` by the api, `apps/backend/src/worker/objects/user/push.ts`) shows as a message
// from them, their picture in place of the app's icon, as Messages and Slack do: the incoming
// message is donated as an `INSendMessageIntent`, then the content updated from it. A bundle without
// the Communication Notifications entitlement (`HazelCommunicationNotifications` in its Info.plist,
// set by `scripts/release.sh` when the profile grants it) attaches the picture instead, which shows
// beside the text.
//
// Each push also goes into the home screen widget's inbox (`Shared/WidgetInbox.swift`), with the
// sender's picture, so the widget is fresh while the app is closed.
//
// The system gives an extension about 30 seconds and little memory, so the picture download has a
// short timeout, and whatever goes wrong the push still shows, as it came.

@preconcurrency import Intents
import UIKit
@preconcurrency import UserNotifications

@objc(NotificationService)
/// Its state is behind `lock`, and the system calls it from its own queues.
final class NotificationService: UNNotificationServiceExtension, @unchecked Sendable {
    /// One delivery per push: the download's answer or the system's deadline, whichever comes first.
    private let lock = NSLock()
    private var deliver: ((UNNotificationContent) -> Void)?
    private var original: UNNotificationContent?
    private var task: URLSessionDataTask?

    /// How long the picture may take before the push shows without it.
    private static let pictureTimeout: TimeInterval = 8
    /// The side of the square picture: the system draws it small.
    private static let pictureSide: CGFloat = 256

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        lock.lock()
        deliver = contentHandler
        original = request.content
        lock.unlock()

        let hazel = request.content.userInfo["hazel"] as? [String: Any]
        Self.remember(request, hazel: hazel)
        guard
            let sender = hazel?["sender"] as? [String: Any],
            let id = sender["id"] as? String,
            let name = sender["name"] as? String
        else { return finish(request.content) }
        let conversation = hazel?["conversation"] as? String
        let from = Sender(id: id, name: name, conversation: conversation)

        guard
            let avatar = sender["avatarUrl"] as? String,
            let url = URL(string: avatar),
            url.scheme == "https" || url.scheme == "http"
        else { return Self.content(request.content, from: from, png: nil, then: finish) }

        var download = URLRequest(url: url)
        download.timeoutInterval = Self.pictureTimeout
        let task = URLSession.shared.dataTask(with: download) { data, response, error in
            let ok = (response as? HTTPURLResponse).map { (200..<300).contains($0.statusCode) } ?? false
            if let error { NSLog("[notification-service] picture: %@", error.localizedDescription) }
            let png = ok ? data.flatMap(Self.squarePng) : nil
            if let png, let file = WidgetInbox.picture(of: id), WidgetInbox.read().signedOut != true {
                try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
                try? png.write(to: file, options: .atomic)
                WidgetInbox.reload()
            }
            Self.content(request.content, from: from, png: png, then: self.finish)
        }
        lock.lock()
        self.task = task
        lock.unlock()
        task.resume()
    }

    /// The deadline: the push shows as it came.
    override func serviceExtensionTimeWillExpire() {
        lock.lock()
        let task = self.task
        let original = self.original
        lock.unlock()
        task?.cancel()
        if let original { finish(original) }
    }

    private func finish(_ content: UNNotificationContent) {
        lock.lock()
        let deliver = self.deliver
        self.deliver = nil
        lock.unlock()
        deliver?(content)
    }

    /// The push as a widget item; the widget draws it the next time WidgetKit asks. Only a push about
    /// a notification: a ringing call (`hazel.kind` `call`) has none, and nothing would take it off.
    private static func remember(_ request: UNNotificationRequest, hazel: [String: Any]?) {
        let content = request.content
        guard let notificationId = hazel?["notificationId"] as? String,
              let channelId = hazel?["channelId"] as? String else { return }
        let aps = content.userInfo["aps"] as? [String: Any]
        let item = WidgetInbox.Item(
            id: notificationId,
            channelId: channelId,
            path: hazel?["path"] as? String,
            title: content.title,
            body: content.body,
            senderId: (hazel?["sender"] as? [String: Any])?["id"] as? String,
            conversation: hazel?["conversation"] as? String,
            at: Date()
        )
        WidgetInbox.update { $0.received(item, badge: (aps?["badge"] as? NSNumber)?.intValue) }
    }

    struct Sender {
        let id: String
        let name: String
        /// The group conversation's name (`#general`); none for a 1:1 DM.
        let conversation: String?
    }

    /// Whether this bundle may show a sender as a person: only one signed with the entitlement.
    private static var communication: Bool {
        let value = Bundle.main.object(forInfoDictionaryKey: "HazelCommunicationNotifications")
        return value as? Bool ?? (value as? String == "YES")
    }

    /// Hands `then` the content as a message from `from`, or with the picture attached when it
    /// cannot be one.
    static func content(
        _ content: UNNotificationContent,
        from: Sender,
        png: Data?,
        then: @escaping @Sendable (UNNotificationContent) -> Void
    ) {
        guard communication else { return then(attached(content, png: png)) }
        message(content, from: from, png: png) { result in
            switch result {
            case .success(let message):
                then(message)
            case .failure(let error):
                NSLog("[notification-service] as a message: %@", error.localizedDescription)
                then(attached(content, png: png))
            }
        }
    }

    /// `content` with the picture attached, which shows beside the text.
    private static func attached(_ content: UNNotificationContent, png: Data?) -> UNNotificationContent {
        guard let png, let attachment = attachment(png) else { return content }
        guard let mutable = content.mutableCopy() as? UNMutableNotificationContent else { return content }
        mutable.attachments = [attachment]
        return mutable
    }

    private static func person(id: String, name: String, image: INImage?, isMe: Bool) -> INPerson {
        INPerson(
            personHandle: INPersonHandle(value: id, type: .unknown),
            nameComponents: nil,
            displayName: name,
            image: image,
            contactIdentifier: nil,
            customIdentifier: id,
            isMe: isMe
        )
    }

    /// The incoming message donated to the system, then `content` updated from it once the donation
    /// is in. A channel's message is a group conversation (more than one recipient), named and
    /// pictured by the sender.
    private static func message(
        _ content: UNNotificationContent,
        from: Sender,
        png: Data?,
        then: @escaping @Sendable (Result<UNNotificationContent, Error>) -> Void
    ) {
        let image = png.map { INImage(imageData: $0) }
        let sender = person(id: from.id, name: from.name, image: image, isMe: false)
        let groupName = from.conversation.map { INSpeakableString(spokenPhrase: $0) }
        let recipients = groupName.map { _ in [person(id: "me", name: "Me", image: nil, isMe: true), sender] }
        let intent = INSendMessageIntent(
            recipients: recipients,
            outgoingMessageType: .outgoingMessageText,
            content: content.body,
            speakableGroupName: groupName,
            conversationIdentifier: content.threadIdentifier.isEmpty ? nil : content.threadIdentifier,
            serviceName: nil,
            sender: sender,
            attachments: nil
        )
        if groupName != nil, let image {
            intent.setImage(image, forParameterNamed: \.speakableGroupName)
        }
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .incoming
        interaction.donate { error in
            if let error { NSLog("[notification-service] donation: %@", error.localizedDescription) }
            then(Result { try content.updating(from: intent) })
        }
    }

    /// `png` as an attachment, through a file of its own (the system moves it into its store).
    private static func attachment(_ png: Data) -> UNNotificationAttachment? {
        let file = FileManager.default.temporaryDirectory
            .appendingPathComponent("hazel-notification-\(UUID().uuidString).png")
        do {
            try png.write(to: file)
            return try UNNotificationAttachment(identifier: "picture", url: file, options: nil)
        } catch {
            try? FileManager.default.removeItem(at: file)
            NSLog("[notification-service] attachment: %@", error.localizedDescription)
            return nil
        }
    }

    /// `data` (any picture the avatars come as, WebP included) as a square PNG cropped to its
    /// centre, as the app draws avatars, at most `pictureSide` across; nil when it is not a picture.
    static func squarePng(_ data: Data) -> Data? {
        guard let picture = UIImage(data: data), let cg = picture.cgImage else { return nil }
        let side = min(cg.width, cg.height)
        guard side > 0,
            let square = cg.cropping(to: CGRect(
                x: (cg.width - side) / 2, y: (cg.height - side) / 2, width: side, height: side
            ))
        else { return nil }
        let out = min(CGFloat(side), pictureSide)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: out, height: out), format: format).pngData { _ in
            // The crop is in the pixels' own frame; the photo's orientation (EXIF) still applies.
            UIImage(cgImage: square, scale: 1, orientation: picture.imageOrientation)
                .draw(in: CGRect(x: 0, y: 0, width: out, height: out))
        }
    }
}
