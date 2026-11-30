import Foundation
import JavaScriptCore
import UIKit

/// `Haptics.play`: the system feedback generators, played on the main queue (the JS thread never
/// waits for them). An unknown kind plays nothing.
enum NativeHaptics {
    static func object(in context: JSContext) -> JSValue {
        let play: @convention(block) (String) -> Void = { kind in
            DispatchQueue.main.async { MainActor.assumeIsolated { Self.play(kind) } }
        }
        let object = JSValue(newObjectIn: context)!
        object.setObject(play, forKeyedSubscript: "play" as NSString)
        return object
    }

    @MainActor
    private static func play(_ kind: String) {
        switch kind {
        case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
        case "warning": UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case "error": UINotificationFeedbackGenerator().notificationOccurred(.error)
        case "selection": UISelectionFeedbackGenerator().selectionChanged()
        case "impact": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        default: break
        }
    }
}

/// `Share.share`: the system share sheet for a link, from the top view controller
/// (`NativeFiles.presenter`). Answers `shared` or `cancelled` once the sheet closes, or an error
/// when there is nothing to present from or the URL is not one.
final class NativeShare: @unchecked Sendable {
    private let pump: JSCallbackPump

    init(pump: JSCallbackPump) { self.pump = pump }

    func object(in context: JSContext) -> JSValue {
        let share: @convention(block) (String, JSValue, JSValue) -> Void = { [pump] url, title, done in
            let callback = JSCallback(done, pump: pump)
            let subject = title.isString ? title.toString() : nil
            DispatchQueue.main.async {
                MainActor.assumeIsolated { Self.present(url: url, title: subject, done: callback) }
            }
        }
        let object = JSValue(newObjectIn: context)!
        object.setObject(share, forKeyedSubscript: "share" as NSString)
        return object
    }

    @MainActor
    private static func present(url: String, title: String?, done: JSCallback) {
        guard let link = URL(string: url) else { return done.call([NSNull(), "Not a URL"]) }
        guard let presenter = NativeFiles.presenter() else { return done.call([NSNull(), "No presenter"]) }
        // A presenter on its way out, or an alert, refuses a new sheet without a word: answer at once.
        if presenter.isBeingDismissed || presenter is UIAlertController {
            return done.call([NSNull(), "Already presenting"])
        }
        let sheet = UIActivityViewController(activityItems: [ShareItem(url: link, title: title)], applicationActivities: nil)
        // Exactly one answer, whichever path ends the share.
        let once = Once(done)
        let answer = once.answer
        sheet.completionWithItemsHandler = { _, completed, _, error in
            if let error {
                answer([NSNull(), error.localizedDescription])
            } else {
                answer([completed ? "shared" : "cancelled", NSNull()])
            }
        }
        // On an iPad the sheet is a popover: it points at the middle of the presenter's view.
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = presenter.view
            popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 0, height: 0)
            popover.permittedArrowDirections = []
        }
        presenter.present(sheet, animated: true)
        // UIKit drops a presentation it refuses (another one under way) with only a log line.
        DispatchQueue.main.async {
            if sheet.presentingViewController == nil && !sheet.isBeingPresented {
                answer([NSNull(), "Already presenting"])
            }
        }
    }
}

/// Hands a share's callback exactly one answer.
private final class Once: @unchecked Sendable {
    private let done: JSCallback
    private let lock = NSLock()
    private var answered = false

    init(_ done: JSCallback) { self.done = done }

    func answer(_ arguments: [any Sendable]) {
        lock.lock()
        let first = !answered
        answered = true
        lock.unlock()
        if first { done.call(arguments) }
    }
}

/// The shared link, with its title as the subject (Mail) and the sheet's header.
private final class ShareItem: NSObject, UIActivityItemSource {
    let url: URL
    let title: String?

    init(url: URL, title: String?) {
        self.url = url
        self.title = title
    }

    func activityViewControllerPlaceholderItem(_: UIActivityViewController) -> Any { url }

    func activityViewController(_: UIActivityViewController, itemForActivityType _: UIActivity.ActivityType?) -> Any? {
        url
    }

    func activityViewController(_: UIActivityViewController, subjectForActivityType _: UIActivity.ActivityType?) -> String {
        title ?? ""
    }
}
