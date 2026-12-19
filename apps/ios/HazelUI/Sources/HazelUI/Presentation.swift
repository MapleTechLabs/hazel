import SwiftUI

// Tessera resolves adaptive requests against the bundled host before sending the props.
// Read each key independently so an optional hint from a newer client cannot mask the rest.
extension Node {
    var presentation: Presentation {
        Presentation(self[prop: "annotations"]?.object ?? [:])
    }
}

struct Presentation {
    enum Mode: String { case system, custom }
    let mode: Mode?
    private let hints: [String: JSONValue]

    init(_ values: [String: JSONValue]) {
        mode = values["tessera.presentation"]?.string.flatMap(Mode.init(rawValue:))
        hints = mode == .system ? values : [:]
    }

    var navigationTitle: NavigationBarItem.TitleDisplayMode? {
        switch hints["apple.navigationTitle"]?.string {
        case "large": .large
        case "inline": .inline
        case "automatic": .automatic
        default: nil
        }
    }

    private func visibility(_ key: String) -> Visibility? {
        switch hints[key]?.string {
        case "visible": .visible
        case "hidden": .hidden
        case "automatic": .automatic
        default: nil
        }
    }

    var toolbarBackground: Visibility? { visibility("apple.toolbarBackground") }
    var dragIndicator: Visibility? { visibility("apple.dragIndicator") }

    var detents: Set<PresentationDetent>? {
        guard let values = hints["apple.detents"]?.array else { return nil }
        var result: Set<PresentationDetent> = []
        for value in values {
            switch value.string {
            case "medium": result.insert(.medium)
            case "large": result.insert(.large)
            default: continue
            }
        }
        return result.isEmpty ? nil : result
    }
}
