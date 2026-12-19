import SwiftUI
import UIKit

/// A picture from a `src`: `data:` URLs decode at once (SVG through `SVGView`, others through UIKit),
/// a `file://` URL (an image the app holds, `NativeImages.swift`) decodes from disk, anything else
/// loads with `AsyncImage`. Fills its frame and crops (the web's `object-fit: cover`), or with `fit`
/// fits inside it whole (`object-fit: contain`: a custom emoji on its tile).
struct Picture: View {
    let src: String
    var fit = false

    var body: some View {
        let mode: ContentMode = fit ? .fit : .fill
        switch Self.decode(src) {
        case let .svg(image):
            SVGView(image: image, fill: !fit)
        case let .bitmap(image):
            Color.clear.overlay { Image(uiImage: image).resizable().aspectRatio(contentMode: mode) }.clipped()
        case .remote:
            AsyncImage(url: URL(string: src)) { phase in
                if let image = phase.image { image.resizable().aspectRatio(contentMode: mode) } else { Color.clear }
            }
            .clipped()
        }
    }

    enum Decoded {
        case svg(SVGImage)
        case bitmap(UIImage)
        case remote
    }

    /// Held files by URL: a body re-evaluated does not read the file again.
    @MainActor private static let files = NSCache<NSString, UIImage>()

    @MainActor static func decode(_ src: String) -> Decoded {
        if src.hasPrefix("file://") {
            if let image = files.object(forKey: src as NSString) { return .bitmap(image) }
            guard let url = URL(string: src), let image = UIImage(contentsOfFile: url.path) else { return .remote }
            files.setObject(image, forKey: src as NSString)
            return .bitmap(image)
        }
        guard let data = inlineData(src) else { return .remote }
        if src.hasPrefix("data:image/svg+xml") {
            let markup = String(decoding: data, as: UTF8.self)
            return SVGImage.named(markup).map(Decoded.svg) ?? .remote
        }
        return UIImage(data: data).map(Decoded.bitmap) ?? .remote
    }

    nonisolated static func inlineData(_ src: String) -> Data? {
        guard src.hasPrefix("data:"), let comma = src.firstIndex(of: ",") else { return nil }
        let header = src[src.index(src.startIndex, offsetBy: 5)..<comma]
        let payload = String(src[src.index(after: comma)...])
        let base64 = header.hasSuffix(";base64")
        return base64 ? Data(base64Encoded: payload) : payload.removingPercentEncoding.map { Data($0.utf8) }
    }
}
