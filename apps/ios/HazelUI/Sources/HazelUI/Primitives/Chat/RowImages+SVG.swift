import SwiftUI
import UIKit

extension RowImages {
    /// A serial worker bounds the number of large temporary surfaces. The SVG
    /// parser here owns its result, without the main-actor cache used by Picture.
    static let vectorQueue = DispatchQueue(label: "sh.hazel.ui.row-vectors", qos: .userInitiated)

    static func rasterizeSVG(_ url: String, pixels: Int) -> UIImage? {
        dispatchPrecondition(condition: .notOnQueue(.main))
        guard let bytes = Picture.inlineData(url),
              let image = SVGImage(markup: String(decoding: bytes, as: UTF8.self)) else { return nil }
        let box = image.viewBox
        guard box.width.isFinite, box.height.isFinite, box.width > 0, box.height > 0,
              box.minX.isFinite, box.minY.isFinite else { return nil }
        let longest = max(box.width, box.height)
        let width = max(1, (box.width / longest * CGFloat(pixels)).rounded())
        let height = max(1, (box.height / longest * CGFloat(pixels)).rounded())
        let scale = min(width / box.width, height / box.height)
        let x = (width - box.width * scale) / 2 - box.minX * scale
        let y = (height - box.height * scale) / 2 - box.minY * scale
        guard x.isFinite, y.isFinite, scale.isFinite, scale > 0,
              let context = RowLayout.context(width: Int(width), height: Int(height), data: nil,
                                              bytesPerRow: 0, opaque: false) else { return nil }
        context.translateBy(x: x, y: height - y)
        context.scaleBy(x: scale, y: -scale)
        UIGraphicsPushContext(context)
        defer { UIGraphicsPopContext() }
        for shape in image.shapes { shape.draw(in: context) }
        guard let bitmap = context.makeImage() else { return nil }
        return UIImage(cgImage: bitmap)
    }
}

private extension SVGImage.Paint {
    var ink: UIColor {
        switch self {
        case .current: .black
        case let .color(r, g, b): UIColor(red: r, green: g, blue: b, alpha: 1)
        }
    }
}

private extension SVGImage.Shape {
    /// The same paint, winding rule, text anchor and stroke conventions as SVGView.
    func draw(in context: CGContext) {
        context.saveGState()
        defer { context.restoreGState() }
        if opacity != 1 {
            context.setAlpha(opacity)
            context.beginTransparencyLayer(auxiliaryInfo: nil)
        }
        defer { if opacity != 1 { context.endTransparencyLayer() } }

        if let text, let fill {
            guard text.size.isFinite, text.size > 0 else { return }
            let label = NSAttributedString(string: text.string, attributes: [
                .font: UIFont.systemFont(ofSize: text.size, weight: text.bold ? .bold : .regular),
                .foregroundColor: fill.ink,
            ])
            let size = label.size()
            context.setAlpha(fillOpacity)
            label.draw(at: CGPoint(x: text.at.x - size.width / 2, y: text.at.y - size.height / 2))
            return
        }
        if let fill {
            context.addPath(path.cgPath)
            context.setFillColor(fill.ink.cgColor)
            context.setAlpha(fillOpacity)
            context.fillPath(using: evenOdd ? .evenOdd : .winding)
        }
        if let stroke, strokeWidth > 0 {
            context.addPath(path.cgPath)
            context.setStrokeColor(stroke.ink.cgColor)
            context.setLineWidth(strokeWidth)
            context.setLineCap(lineCap)
            context.setLineJoin(lineJoin)
            context.setAlpha(strokeOpacity)
            context.strokePath()
        }
    }
}
