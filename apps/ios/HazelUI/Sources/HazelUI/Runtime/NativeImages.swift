import Foundation
import ImageIO
import JavaScriptCore
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// The settings uploads' images on iOS (`apps/ios/script/photos.ts`): one image picked from Photos
/// (or Files, for custom emoji), held like any `NativeFiles` file, and the avatar's square crop. An
/// image whose type the upload does not take (a HEIC photo) is re-encoded as the caller's fallback
/// type, upright and at most the caller's size. JS shows a held image by its `file://` URL.
extension NativeFiles {
    func installImages(on object: JSValue) {
        // pickImage(accept: [mime], fallback: mime, maxSide, offerFiles, done(image | null, error | null))
        let pickImage: @convention(block) (JSValue, String, Int, Bool, JSValue) -> Void = { [weak self] accept, fallback, maxSide, offerFiles, done in
            guard let self else { return }
            let types = (accept.toArray() as? [String]) ?? []
            self.pickImage(
                accept: types, fallback: fallback, maxSide: max(1, maxSide), offerFiles: offerFiles,
                done: JSCallback(done, pump: self.pump)
            )
        }
        // cropSquare(handle, x, y, size, side, done(image | null, error | null)): `x`, `y`, `size` in
        // the upright image's pixels, as `pickImage` measured it.
        let cropSquare: @convention(block) (String, Double, Double, Double, Int, JSValue) -> Void = { [weak self] handle, x, y, size, side, done in
            guard let self else { return }
            let callback = JSCallback(done, pump: self.pump)
            guard let file = self.heldFile(handle) else { return callback.call([NSNull(), "load"]) }
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                switch Self.crop(file, rect: CGRect(x: x, y: y, width: size, height: size), side: side) {
                case let .success(cropped):
                    self?.keep([cropped])
                    callback.call([Self.imageJSON(cropped), NSNull()])
                case let .failure(reason):
                    callback.call([NSNull(), reason.rawValue])
                }
            }
        }
        object.setObject(pickImage, forKeyedSubscript: "pickImage" as NSString)
        object.setObject(cropSquare, forKeyedSubscript: "cropSquare" as NSString)
    }

    private func pickImage(accept: [String], fallback: String, maxSide: Int, offerFiles: Bool, done: JSCallback) {
        let accepted = accept.compactMap { UTType(mimeType: $0) }
        let finish: @Sendable (ImagePickOutcome) -> Void = { [weak self] outcome in
            switch outcome {
            case .cancelled:
                done.call([NSNull(), NSNull()])
            case .failed:
                done.call([NSNull(), "unreadable"])
            case let .picked(file):
                // Off the main thread: a re-encode decodes the whole photo.
                let files = self
                DispatchQueue.global(qos: .userInitiated).async {
                    guard let image = Self.normalized(file, accept: accept, fallback: fallback, maxSide: maxSide) else {
                        return done.call([NSNull(), "unreadable"])
                    }
                    files?.keep([image])
                    done.call([Self.imageJSON(image), NSNull()])
                }
            }
        }
        Task { @MainActor in
            guard let presenter = Self.presenter() else { return finish(.failed) }
            let delegate = ImagePickerDelegate(accepted: accepted, finish: finish)
            guard offerFiles else { return delegate.presentPhotos(from: presenter) }
            let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
            sheet.addAction(UIAlertAction(title: "Photo Library", style: .default) { _ in delegate.presentPhotos(from: presenter) })
            sheet.addAction(UIAlertAction(title: "Choose File", style: .default) { _ in delegate.presentFiles(from: presenter) })
            sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in delegate.cancel() })
            if let popover = sheet.popoverPresentationController {
                popover.sourceView = presenter.view
                popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 0, height: 0)
                popover.permittedArrowDirections = []
            }
            // A tap outside (or the iPad popover's dismissal) answers as Cancel does; a chosen action
            // dismisses the sheet itself, which is not a user dismissal, so it never pre-empts that pick.
            sheet.presentationController?.delegate = delegate
            presenter.present(sheet, animated: true)
        }
    }

    private func heldFile(_ handle: String) -> Held? {
        lock.lock()
        defer { lock.unlock() }
        return held[handle]
    }

    /// A held file as JS sees it, with its `file://` URL and upright size.
    static func imageJSON(_ file: Held) -> [String: any Sendable] {
        var object = file.json
        object["url"] = file.url.absoluteString
        if let (width, height) = uprightSize(file.url) {
            object["width"] = width
            object["height"] = height
        }
        return object
    }

    /// The image's size as it shows (its EXIF orientation applied), from the header.
    static func uprightSize(_ url: URL) -> (Int, Int)? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int
        else { return nil }
        let orientation = properties[kCGImagePropertyOrientation] as? UInt32 ?? 1
        return (5 ... 8).contains(orientation) ? (height, width) : (width, height)
    }

    /// The whole image upright, at most `maxSide` on its longest side.
    private static func upright(_ url: URL, maxSide: Int) -> CGImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), let (width, height) = uprightSize(url) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: min(maxSide, max(width, height)),
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }

    /// The file as is when its type is accepted (or it is no image at all: the upload's check says
    /// so), else re-encoded as `fallback` in its place. `nil` when the re-encode fails.
    static func normalized(_ file: Held, accept: [String], fallback: String, maxSide: Int) -> Held? {
        guard !accept.contains(file.type), file.type.hasPrefix("image/") else { return file }
        let folder = file.url.deletingLastPathComponent()
        defer { try? FileManager.default.removeItem(at: file.url) }
        guard let type = UTType(mimeType: fallback), let image = upright(file.url, maxSide: maxSide) else {
            try? FileManager.default.removeItem(at: folder)
            return nil
        }
        let base = file.url.deletingPathExtension().lastPathComponent
        let target = folder.appendingPathComponent("\(base.isEmpty ? "image" : base).\(type.preferredFilenameExtension ?? "img")")
        guard write(image, as: type, to: target) else {
            try? FileManager.default.removeItem(at: folder)
            return nil
        }
        return measured(handle: file.handle, url: target, type: fallback, image: image)
    }

    enum CropFailure: String, Error { case load, encode }

    /// The `rect` of the upright image drawn into a `side`px square: a PNG when the image has
    /// transparency, else a JPEG. A new held file; the original stays held.
    static func crop(_ file: Held, rect: CGRect, side: Int) -> Result<Held, CropFailure> {
        guard rect.width > 0, side > 0, let image = upright(file.url, maxSide: Int.max) else { return .failure(.load) }
        let opaque: [CGImageAlphaInfo] = [.none, .noneSkipFirst, .noneSkipLast]
        let hasAlpha = !opaque.contains(image.alphaInfo)
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                  data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                  bitmapInfo: (hasAlpha ? CGImageAlphaInfo.premultipliedLast : CGImageAlphaInfo.noneSkipLast).rawValue
              )
        else { return .failure(.encode) }
        context.interpolationQuality = .high
        // Core Graphics counts from the bottom: the square's top row lands on the context's top.
        let scale = CGFloat(side) / rect.width
        let height = CGFloat(image.height)
        context.draw(image, in: CGRect(
            x: -rect.minX * scale,
            y: -(height - rect.minY - rect.height) * scale,
            width: CGFloat(image.width) * scale,
            height: height * scale
        ))
        guard let square = context.makeImage() else { return .failure(.encode) }
        let type: UTType = hasAlpha ? .png : .jpeg
        let handle = UUID().uuidString.lowercased()
        let folder = directory.appendingPathComponent(handle, isDirectory: true)
        let target = folder.appendingPathComponent("avatar.\(hasAlpha ? "png" : "jpg")")
        do { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) } catch { return .failure(.encode) }
        guard write(square, as: type, to: target) else {
            try? FileManager.default.removeItem(at: folder)
            return .failure(.encode)
        }
        return .success(measured(handle: handle, url: target, type: type.preferredMIMEType ?? "", image: square))
    }

    private static func write(_ image: CGImage, as type: UTType, to url: URL) -> Bool {
        guard let destination = CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil) else { return false }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        return CGImageDestinationFinalize(destination)
    }

    private static func measured(handle: String, url: URL, type: String, image: CGImage) -> Held {
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        return Held(handle: handle, url: url, name: url.lastPathComponent, size: size, type: type, width: image.width, height: image.height)
    }
}

enum ImagePickOutcome: Sendable {
    case picked(NativeFiles.Held)
    case cancelled
    case failed
}

/// One image from Photos or Files. Kept alive by the picker it serves until it answers once; a
/// picker swiped away answers as a cancel.
@MainActor
private final class ImagePickerDelegate: NSObject, PHPickerViewControllerDelegate, UIDocumentPickerDelegate,
    UIAdaptivePresentationControllerDelegate
{
    private let accepted: [UTType]
    private let finish: @Sendable (ImagePickOutcome) -> Void
    private var answered = false
    private static var key: UInt8 = 0

    init(accepted: [UTType], finish: @escaping @Sendable (ImagePickOutcome) -> Void) {
        self.accepted = accepted
        self.finish = finish
    }

    func presentPhotos(from presenter: UIViewController) {
        var configuration = PHPickerConfiguration()
        configuration.filter = .images
        configuration.selectionLimit = 1
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        present(picker, from: presenter)
    }

    func presentFiles(from presenter: UIViewController) {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: accepted.isEmpty ? [.image] : accepted, asCopy: true)
        picker.allowsMultipleSelection = false
        picker.delegate = self
        present(picker, from: presenter)
    }

    func cancel() { answer(.cancelled) }

    private func present(_ picker: UIViewController, from presenter: UIViewController) {
        picker.presentationController?.delegate = self
        objc_setAssociatedObject(picker, &Self.key, self, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        presenter.present(picker, animated: true)
    }

    private func answer(_ outcome: ImagePickOutcome) {
        guard !answered else { return }
        answered = true
        finish(outcome)
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let provider = results.first?.itemProvider else { return answer(.cancelled) }
        // An accepted representation when the photo has one (a PNG, a GIF), else any image (HEIC).
        let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
        let accepted = accepted
        guard let type = types.first(where: { type in accepted.contains { type.conforms(to: $0) } })
            ?? types.first(where: { $0.conforms(to: .image) })
        else { return answer(.failed) }
        let suggested = provider.suggestedName
        provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
            // The file is gone when this returns: copy it first.
            let file = url.flatMap { url in
                NativeFiles.copy(url, name: suggested.map { url.pathExtension.isEmpty ? $0 : "\($0).\(url.pathExtension)" } ?? url.lastPathComponent)
            }
            Task { @MainActor in self.answer(file.map(ImagePickOutcome.picked) ?? .failed) }
        }
    }

    func documentPicker(_: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let url = urls.first else { return answer(.cancelled) }
        answer(NativeFiles.copy(url, name: url.lastPathComponent).map(ImagePickOutcome.picked) ?? .failed)
    }

    func documentPickerWasCancelled(_: UIDocumentPickerViewController) {
        answer(.cancelled)
    }

    func presentationControllerDidDismiss(_: UIPresentationController) {
        answer(.cancelled)
    }
}
