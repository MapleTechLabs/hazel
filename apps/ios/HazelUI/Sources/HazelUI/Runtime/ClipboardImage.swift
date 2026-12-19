import ImageIO
import UIKit

/// One bounded image per copy request. The session owns this delegate and
/// serializes all access to its buffer on its private delegate queue.
final class ClipboardImage: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private static let byteLimit = 16 * 1024 * 1024
    private var bytes = Data()
    private var accepted = false
    private let completion: @MainActor @Sendable (UIImage?) -> Void

    private init(_ completion: @MainActor @Sendable @escaping (UIImage?) -> Void) {
        self.completion = completion
    }

    static func load(_ url: URL, configuration: URLSessionConfiguration = .ephemeral,
                     completion: @MainActor @Sendable @escaping (UIImage?) -> Void) {
        configuration.timeoutIntervalForRequest = 10
        configuration.timeoutIntervalForResource = 30
        configuration.urlCache = nil
        let session = URLSession(configuration: configuration, delegate: ClipboardImage(completion), delegateQueue: nil)
        session.dataTask(with: url).resume()
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void) {
        if let http = response as? HTTPURLResponse, http.statusCode == 200,
           http.mimeType?.lowercased().hasPrefix("image/") == true,
           http.expectedContentLength <= Self.byteLimit {
            accepted = true
        }
        completionHandler(accepted ? .allow : .cancel)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        // Missing, compressed and inaccurate Content-Length values cannot bypass the cap.
        guard accepted, data.count <= Self.byteLimit - bytes.count else {
            accepted = false
            dataTask.cancel()
            return
        }
        bytes.append(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        session.finishTasksAndInvalidate()
        let image = accepted && error == nil ? decode() : nil
        DispatchQueue.main.async { [completion] in completion(image) }
    }

    private func decode() -> UIImage? {
        // Check dimensions before allocating pixels. Decode only the first frame
        // and apply the image orientation off the main queue.
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              CGImageSourceGetStatus(source) == .statusComplete,
              let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = info[kCGImagePropertyPixelWidth] as? Int, (1...8192).contains(width),
              let height = info[kCGImagePropertyPixelHeight] as? Int, (1...8192).contains(height),
              width * height <= 16_777_216 else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: max(width, height),
            kCGImageSourceShouldCacheImmediately: true,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: image)
    }
}
