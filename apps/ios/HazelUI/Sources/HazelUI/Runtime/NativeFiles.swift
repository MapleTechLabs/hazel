import Foundation
import ImageIO
import JavaScriptCore
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// `Files` on iOS (`packages/client-data/src/platform/jsc/ui-services.ts`): the system pickers, the
/// composer's drops and pastes (`holdDropped`), and the presigned PUT straight from disk. A file is
/// copied into a temporary folder of its own and named to JS by a handle; its bytes never enter JS.
public final class NativeFiles: @unchecked Sendable {
    /// A file held for JS, until it is released.
    struct Held: Sendable {
        let handle: String
        let url: URL
        let name: String
        let size: Int
        let type: String
        let width: Int?
        let height: Int?

        var kind: String {
            type.hasPrefix("image/") ? "image" : type.hasPrefix("video/") ? "video" : "file"
        }

        var json: [String: any Sendable] {
            var object: [String: any Sendable] = [
                "handle": handle, "name": name, "size": size, "type": type, "kind": kind, "url": url.absoluteString,
            ]
            if let width, let height {
                object["width"] = width
                object["height"] = height
            }
            return object
        }
    }

    let pump: JSCallbackPump
    let lock = NSLock()
    var held: [String: Held] = [:]
    private var uploads: [Int: URLSessionUploadTask] = [:]
    /// Each upload's progress observation, while it runs (`uploadWithProgress`).
    private var watching: [Int: NSKeyValueObservation] = [:]
    private var nextUpload = 1
    private let session = URLSession(configuration: .ephemeral)

    /// Files dropped or pasted on a composer, until JS takes them (`Files.dropped`).
    nonisolated(unsafe) private static var dropped: [String: [Held]] = [:]
    private static let droppedLock = NSLock()

    /// Where pickers present from; the key window's top view controller by default.
    @MainActor public static var presenter: () -> UIViewController? = {
        let root = UIApplication.shared.connectedScenes
            .compactMap { ($0 as? UIWindowScene)?.keyWindow }
            .first?.rootViewController
        var top = root
        while let presented = top?.presentedViewController { top = presented }
        return top
    }

    init(pump: JSCallbackPump) { self.pump = pump }

    static let directory = FileManager.default.temporaryDirectory.appendingPathComponent("hazel-files", isDirectory: true)

    /// One unguessable, single-use transfer per drop. A delayed JS command can only
    /// claim the files in the event that created it, even with multiple editors mounted.
    static func take(_ transfer: String) -> [Held] {
        droppedLock.withLock { dropped.removeValue(forKey: transfer) ?? [] }
    }

    private static func discard(_ files: [Held]) {
        for file in files { try? FileManager.default.removeItem(at: file.url.deletingLastPathComponent()) }
    }

    @MainActor static func stage(_ providers: [NSItemProvider], tree: Tree, node: Node, timeout: Duration = .seconds(60)) -> Bool {
        // Ask the system for the offered content, never a path encoded in URL
        // metadata. Skip unsupported providers before assigning file indices.
        let eligible = providers.compactMap { provider in
            provider.registeredTypeIdentifiers.first { identifier in
                guard let type = UTType(identifier) else { return false }
                return type.conforms(to: .data) && !type.conforms(to: .url)
            }.map { (provider, $0) }
        }
        guard !eligible.isEmpty, tree.node(node.id) === node, !tree.insideRetiredSubtree(node.id),
              tree.handles(node.id, "files") else { return false }
        let drop = DropBatch(tree: tree, node: node, count: eligible.count)
        drop.start(eligible, timeout: timeout)
        return true
    }

    /// The provider owns its temporary URL only inside the callback. Copy it
    /// there, then settle the ordered batch exactly once on the main actor.
    @MainActor private final class DropBatch {
        private weak var tree: Tree?
        private weak var node: Node?
        private var files: [Held?]
        private var requests: [Progress] = []
        private var deadline: Task<Void, Never>?

        init(tree: Tree, node: Node, count: Int) {
            self.tree = tree
            self.node = node
            files = Array(repeating: nil, count: count)
        }

        func start(_ providers: [(NSItemProvider, String)], timeout: Duration) {
            // The deadline owns the batch until settlement. A stalled provider
            // must not retain the batch, tree or copies beyond that point.
            deadline = Task {
                do { try await Task.sleep(for: timeout) } catch { return }
                finish(success: false)
            }
            for (index, item) in providers.enumerated() {
                let request = item.0.loadFileRepresentation(forTypeIdentifier: item.1) { [weak self] url, error in
                    guard let self else { return }
                    let file = url.flatMap { error == nil && $0.isFileURL ? copy($0, name: $0.lastPathComponent) : nil }
                    Task { @MainActor in self.receive(file, at: index) }
                }
                requests.append(request)
            }
        }

        private func receive(_ file: Held?, at index: Int) {
            guard deadline != nil, files[index] == nil else {
                if let file { discard([file]) }
                return
            }
            guard let file else { return finish(success: false) }
            files[index] = file
            if !files.contains(where: { $0 == nil }) { finish(success: true) }
        }

        private func finish(success: Bool) {
            guard let deadline else { return }
            self.deadline = nil
            deadline.cancel()
            if !success { requests.forEach { $0.cancel() } }
            requests.removeAll()
            let staged = files.compactMap { $0 }
            files.removeAll()
            guard let tree, let node, tree.node(node.id) === node, !tree.insideRetiredSubtree(node.id),
                  tree.handles(node.id, "files") else { return discard(staged) }
            guard success else {
                discard(staged)
                tree.fire(node.id, "files", ["count": 0])
                return
            }
            let transfer = UUID().uuidString
            droppedLock.withLock { dropped[transfer] = staged }
            tree.fire(node.id, "files", ["count": .number(Double(staged.count)), "transfer": .string(transfer)])
            DispatchQueue.global().asyncAfter(deadline: .now() + 60) { discard(take(transfer)) }
        }
    }

    func object(in context: JSContext) -> JSValue {
        // `accept`: "media" (Photos), "attach" (the system's choice of Photos or Files, as Messages and
        // Mail offer it), else Files.
        let pick: @convention(block) (String, Bool, JSValue) -> Void = { [weak self] accept, multiple, done in
            guard let self else { return }
            let callback = JSCallback(done, pump: self.pump)
            if accept == "attach" {
                self.chooseSource(multiple: multiple, done: callback)
            } else {
                self.pick(media: accept == "media", multiple: multiple, done: callback)
            }
        }
        let takeDropped: @convention(block) (JSValue) -> [[String: Any]] = { [weak self] value in
            guard let self, value.isString, let transfer = value.toString() else { return [] }
            let files = Self.take(transfer)
            self.keep(files)
            return files.map(\.json)
        }
        let upload: @convention(block) (String, String, String, JSValue) -> Int = { [weak self] handle, url, type, done in
            guard let self else { return 0 }
            return self.upload(handle, to: url, contentType: type, progress: nil, done: JSCallback(done, pump: self.pump))
        }
        // As `upload`, also calling `progress` with the share sent (0 to 1) as it goes.
        let uploadWithProgress: @convention(block) (String, String, String, JSValue, JSValue) -> Int = {
            [weak self] handle, url, type, progress, done in
            guard let self else { return 0 }
            return self.upload(
                handle, to: url, contentType: type, progress: JSCallback(progress, pump: self.pump),
                done: JSCallback(done, pump: self.pump))
        }
        let cancel: @convention(block) (Int) -> Void = { [weak self] id in
            guard let self else { return }
            self.lock.lock()
            let task = self.uploads.removeValue(forKey: id)
            let watch = self.watching.removeValue(forKey: id)
            self.lock.unlock()
            watch?.invalidate()
            task?.cancel()
        }
        let release: @convention(block) (String) -> Void = { [weak self] handle in
            guard let self else { return }
            self.lock.lock()
            let file = self.held.removeValue(forKey: handle)
            self.lock.unlock()
            if let file { try? FileManager.default.removeItem(at: file.url.deletingLastPathComponent()) }
        }
        let object = JSValue(newObjectIn: context)!
        object.setObject(pick, forKeyedSubscript: "pick" as NSString)
        object.setObject(takeDropped, forKeyedSubscript: "takeDropped" as NSString)
        object.setObject(upload, forKeyedSubscript: "upload" as NSString)
        object.setObject(uploadWithProgress, forKeyedSubscript: "uploadWithProgress" as NSString)
        object.setObject(cancel, forKeyedSubscript: "cancel" as NSString)
        object.setObject(release, forKeyedSubscript: "release" as NSString)
        installImages(on: object)
        return object
    }

    /// The runtime ends (`NativePlatform.shutdown`): its uploads stop, and the files it still holds
    /// (a photo picked and never uploaded, a crop left behind) are deleted, as no script can release
    /// them any more.
    func shutdown() {
        lock.lock()
        let tasks = Array(uploads.values)
        let files = Array(held.values)
        let watches = Array(watching.values)
        uploads = [:]
        watching = [:]
        held = [:]
        lock.unlock()
        for watch in watches { watch.invalidate() }
        for task in tasks { task.cancel() }
        for file in files { try? FileManager.default.removeItem(at: file.url.deletingLastPathComponent()) }
    }

    func keep(_ files: [Held]) {
        lock.lock()
        for file in files { held[file.handle] = file }
        lock.unlock()
    }

    /// A copy of `source` in a folder of its own, measured; `nil` when it cannot be read.
    static func copy(_ source: URL, name: String) -> Held? {
        let handle = UUID().uuidString.lowercased()
        let folder = directory.appendingPathComponent(handle, isDirectory: true)
        let target = folder.appendingPathComponent(name.isEmpty ? "file" : (name as NSString).lastPathComponent)
        let scoped = source.startAccessingSecurityScopedResource()
        defer { if scoped { source.stopAccessingSecurityScopedResource() } }
        do {
            guard try source.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else { return nil }
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try FileManager.default.copyItem(at: source, to: target)
        } catch {
            NativePlatform.log.error("[files] could not copy \(name, privacy: .public): \(error, privacy: .public)")
            return nil
        }
        let size = (try? target.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        let type = UTType(filenameExtension: target.pathExtension)?.preferredMIMEType ?? ""
        var width: Int?
        var height: Int?
        // The image's size from its header, without decoding it.
        if type.hasPrefix("image/"), let image = CGImageSourceCreateWithURL(target as CFURL, nil),
           let properties = CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [CFString: Any]
        {
            width = properties[kCGImagePropertyPixelWidth] as? Int
            height = properties[kCGImagePropertyPixelHeight] as? Int
        }
        return Held(handle: handle, url: target, name: target.lastPathComponent, size: size, type: type, width: width, height: height)
    }

    private func pick(media: Bool, multiple: Bool, done: JSCallback) {
        let finish: @Sendable ([Held]?) -> Void = { [weak self] files in
            guard let files else { return done.call([NSNull(), "denied"]) }
            self?.keep(files)
            done.call([files.map(\.json), NSNull()])
        }
        Task { @MainActor in
            guard let presenter = Self.presenter() else { return finish(nil) }
            let delegate = PickerDelegate(finish: finish)
            if media {
                var configuration = PHPickerConfiguration()
                configuration.filter = .any(of: [.images, .videos])
                configuration.selectionLimit = multiple ? 0 : 1
                let picker = PHPickerViewController(configuration: configuration)
                picker.delegate = delegate
                delegate.retain(picker)
                presenter.present(picker, animated: true)
            } else {
                let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
                picker.allowsMultipleSelection = multiple
                picker.delegate = delegate
                delegate.retain(picker)
                presenter.present(picker, animated: true)
            }
        }
    }

    /// The composer's Attach: an action sheet offering Photos or Files, then that picker. A cancel
    /// (the sheet's Cancel, or a tap outside it) picks nothing.
    private func chooseSource(multiple: Bool, done: JSCallback) {
        Task { @MainActor in
            guard let presenter = Self.presenter() else { return done.call([NSNull(), "denied"]) }
            let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
            sheet.addAction(UIAlertAction(title: "Photo Library", style: .default) { [weak self] _ in
                self?.pick(media: true, multiple: multiple, done: done)
            })
            sheet.addAction(UIAlertAction(title: "Choose File", style: .default) { [weak self] _ in
                self?.pick(media: false, multiple: multiple, done: done)
            })
            sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done.call([[[String: any Sendable]](), NSNull()]) })
            sheet.actions[0].setValue(UIImage(systemName: "photo.on.rectangle"), forKey: "image")
            sheet.actions[1].setValue(UIImage(systemName: "folder"), forKey: "image")
            // The sheet points at Attach, the composer's first action, as iOS 26 points a menu at its
            // button (an unanchored one would sit mid-screen like an alert).
            if let popover = sheet.popoverPresentationController {
                let fallback = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.maxY - 80, width: 1, height: 1)
                let actions = ComposerDrops.actions.map { presenter.view.convert($0, from: nil) }
                popover.sourceView = presenter.view
                popover.sourceRect = actions.map { CGRect(x: $0.minX, y: $0.minY, width: min(88, $0.width), height: $0.height) } ?? fallback
                popover.permittedArrowDirections = [.down, .up]
            }
            presenter.present(sheet, animated: true)
        }
    }

    private func upload(
        _ handle: String, to url: String, contentType: String, progress: JSCallback?, done: JSCallback
    ) -> Int {
        lock.lock()
        let file = held[handle]
        let id = nextUpload
        nextUpload += 1
        lock.unlock()
        guard let file, let target = URL(string: url) else {
            done.call([0, "No such file or URL"])
            return id
        }
        var request = URLRequest(url: target)
        request.httpMethod = "PUT"
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 120
        let task = session.uploadTask(with: request, fromFile: file.url) { [weak self] _, response, error in
            self?.lock.lock()
            let wasCancelled = self?.uploads.removeValue(forKey: id) == nil
            let watch = self?.watching.removeValue(forKey: id)
            self?.lock.unlock()
            watch?.invalidate()
            if wasCancelled { return }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            done.call([status, error.map { $0.localizedDescription as any Sendable } ?? NSNull()])
        }
        // The share sent, at most every whole percent, so a large file does not flood the script.
        let watch = progress.map { progress in
            let last = LastPercent()
            return task.progress.observe(\.fractionCompleted) { sent, _ in
                let percent = (sent.fractionCompleted * 100).rounded(.down)
                guard last.advance(to: percent) else { return }
                progress.call([percent / 100])
            }
        }
        lock.lock()
        uploads[id] = task
        if let watch { watching[id] = watch }
        lock.unlock()
        task.resume()
        return id
    }
}

/// The last whole percent an upload reported; KVO may call from any thread.
private final class LastPercent: @unchecked Sendable {
    private let lock = NSLock()
    private var percent: Double = -1

    /// Whether `next` is new (and now the last).
    func advance(to next: Double) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard next != percent else { return false }
        percent = next
        return true
    }
}

/// The pickers' delegate, kept alive by the picker it serves until it answers once. A picker swiped
/// away answers as a cancel (`presentationControllerDidDismiss`), so the script never waits on it.
@MainActor
private final class PickerDelegate: NSObject, PHPickerViewControllerDelegate, UIDocumentPickerDelegate,
    UIAdaptivePresentationControllerDelegate
{
    private let finish: @Sendable ([NativeFiles.Held]?) -> Void
    private var picker: UIViewController?
    private var answered = false

    init(finish: @escaping @Sendable ([NativeFiles.Held]?) -> Void) { self.finish = finish }

    func retain(_ picker: UIViewController) {
        self.picker = picker
        picker.presentationController?.delegate = self
        objc_setAssociatedObject(picker, &PickerDelegate.key, self, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    }

    private static var key: UInt8 = 0

    private func answer(_ files: [NativeFiles.Held]) {
        guard !answered else { return }
        answered = true
        finish(files)
        picker = nil
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard !results.isEmpty else { return answer([]) }
        let group = DispatchGroup()
        let collected = SendableBox(NSMutableArray())
        let lock = NSLock()
        for result in results {
            let provider = result.itemProvider
            guard let type = provider.registeredTypeIdentifiers.first else { continue }
            let suggested = provider.suggestedName
            group.enter()
            provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
                // The file is gone when this returns: copy it first.
                if let url, let file = NativeFiles.copy(url, name: suggested.map { name in
                    url.pathExtension.isEmpty ? name : "\(name).\(url.pathExtension)"
                } ?? url.lastPathComponent) {
                    lock.lock()
                    collected.value.add(SendableBox(file))
                    lock.unlock()
                }
                group.leave()
            }
        }
        group.notify(queue: .main) {
            let files = collected.value.compactMap { ($0 as? SendableBox<NativeFiles.Held>)?.value }
            MainActor.assumeIsolated { self.answer(files) }
        }
    }

    func documentPicker(_: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        answer(urls.compactMap { NativeFiles.copy($0, name: $0.lastPathComponent) })
    }

    func documentPickerWasCancelled(_: UIDocumentPickerViewController) {
        answer([])
    }

    /// Swiped down without picking: only the user's dismissal calls this, never the picker's own
    /// `dismiss` after a pick, so a pick still loading is not cut short.
    func presentationControllerDidDismiss(_: UIPresentationController) {
        answer([])
    }
}
