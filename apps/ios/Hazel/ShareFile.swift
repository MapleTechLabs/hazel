import JavaScriptCore
import UIKit

/// `__native.shell.shareFile` (`script/customers.ts`): a file the script made (a customers CSV export)
/// goes to the system share sheet, where the user saves it to Files or sends it on. The web's
/// browser download, on a phone.
enum ShareFile {
    nonisolated static func object(in context: JSContext) -> JSValue {
        let share: @convention(block) (String, String) -> Void = { filename, text in
            DispatchQueue.main.async { MainActor.assumeIsolated { present(filename: filename, text: text) } }
        }
        return JSValue(object: share, in: context)
    }

    @MainActor
    private static func present(filename: String, text: String) {
        // The name as given, without any path: the file lands in the app's own temporary folder.
        let name = (filename as NSString).lastPathComponent.isEmpty ? "export.txt" : (filename as NSString).lastPathComponent
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do {
            try Data(text.utf8).write(to: url, options: .atomic)
        } catch {
            NSLog("[share] could not write %@: %@", name, error.localizedDescription)
            return
        }
        guard let root = UIApplication.shared.connectedScenes
            .compactMap({ ($0 as? UIWindowScene)?.keyWindow?.rootViewController })
            .first
        else {
            // No window to present from: the file goes, and the miss is logged rather than silent.
            try? FileManager.default.removeItem(at: url)
            NSLog("[share] no window to present the share sheet for %@", name)
            return
        }
        var top = root
        while let presented = top.presentedViewController { top = presented }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: url) }
        sheet.popoverPresentationController?.sourceView = top.view
        top.present(sheet, animated: true)
    }
}
