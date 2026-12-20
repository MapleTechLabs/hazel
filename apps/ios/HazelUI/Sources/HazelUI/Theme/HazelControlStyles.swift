import CoreGraphics
import SwiftUI

/// A pure Swift style sheet for a HazelUI primitive, resolving `HazelStyle` from generated
/// `TesseraTheme` tokens, option variants, boolean flags, interaction states, and size class.
public struct HazelStyleSheet: Sendable {
    public let defaults: [String: String]
    public let inert: Set<HazelState>
    private let resolve: @Sendable (
        _ part: String?,
        _ options: [String: String],
        _ flags: Set<String>,
        _ states: Set<HazelState>,
        _ partStates: [String: Set<HazelState>],
        _ isInert: Bool,
        _ sizeClass: TesseraTheme.SizeClass
    ) -> HazelStyle

    public init(
        defaults: [String: String] = [:],
        inert: Set<HazelState> = [.disabled],
        resolve: @escaping @Sendable (
            _ part: String?,
            _ options: [String: String],
            _ flags: Set<String>,
            _ states: Set<HazelState>,
            _ partStates: [String: Set<HazelState>],
            _ isInert: Bool,
            _ sizeClass: TesseraTheme.SizeClass
        ) -> HazelStyle
    ) {
        self.defaults = defaults
        self.inert = inert
        self.resolve = resolve
    }

    private static let interactiveStates: Set<HazelState> = [
        .hover, .pressed, .focus, .focused, .focusVisible, .focusWithin, .groupHover,
    ]

    public func style(
        part: String? = nil,
        options: [String: String] = [:],
        flags: Set<String> = [],
        states: Set<HazelState> = [],
        partStates: [String: Set<HazelState>] = [:],
        sizeClass: TesseraTheme.SizeClass = .compact,
        initial: HazelStyle = HazelStyle()
    ) -> HazelStyle {
        var merged = defaults
        for (k, v) in options { merged[k] = v }
        let isInert = !inert.isDisjoint(with: states)
            || (inert.contains(.disabled) && flags.contains("disabled"))
            || (inert.contains(.loading) && flags.contains("loading"))
        let active = isInert ? states.subtracting(Self.interactiveStates) : states
        let resolved = resolve(part, merged, flags, active, partStates, isInert, sizeClass)
        return initial.merged(resolved)
    }

    public func styles(
        _ parts: [String],
        options: [String: String] = [:],
        flags: Set<String> = [],
        states: Set<HazelState> = [],
        partStates: [String: Set<HazelState>] = [:],
        sizeClass: TesseraTheme.SizeClass
    ) -> [String: HazelStyle] {
        var out = ["": style(options: options, flags: flags, states: states, partStates: partStates, sizeClass: sizeClass)]
        for part in parts {
            out[part] = style(part: part, options: options, flags: flags, states: states, partStates: partStates, sizeClass: sizeClass)
        }
        return out
    }
}

@inline(__always)
func matchesPartState(
    _ map: [String: Set<HazelState>],
    _ part: String,
    all: Set<HazelState>,
    none: Set<HazelState>,
    isInert: Bool
) -> Bool {
    let own = map[part] ?? []
    let interactive: Set<HazelState> = [.hover, .pressed, .focus, .focused, .focusVisible, .focusWithin, .groupHover]
    if (isInert || own.contains(.disabled)) && !all.isDisjoint(with: interactive) {
        return false
    }
    return all.isSubset(of: own) && none.isDisjoint(with: own)
}

/// HazelUI native SwiftUI control style definitions backed by generated `TesseraTheme` tokens.
public enum HazelControlStyles {
    public static func sheet(named name: String) -> HazelStyleSheet? {
        byName[name]
    }

    private static let byName: [String: HazelStyleSheet] = [
        "divider": divider,
        "frame": frame,
        "grid": grid,
        "scroll": scroll,
        "spacer": spacer,
        "stack": stack,
        "callStage": callStage,
        "avatar": avatar,
        "avatarStack": avatarStack,
        "badge": badge,
        "banner": banner,
        "callTile": callTile,
        "channelIcon": channelIcon,
        "chart": chart,
        "codeBlock": codeBlock,
        "emptyState": emptyState,
        "heading": heading,
        "heatmap": heatmap,
        "iconTile": iconTile,
        "image": image,
        "peopleStrip": peopleStrip,
        "progress": progress,
        "richText": richText,
        "statTile": statTile,
        "text": text,
        "button": button,
        "choiceGroup": choiceGroup,
        "composer": composer,
        "datePicker": datePicker,
        "dropZone": dropZone,
        "link": link,
        "searchField": searchField,
        "select": select,
        "slider": slider,
        "textArea": textArea,
        "textField": textField,
        "toggle": toggle,
        "list": list,
        "listDivider": listDivider,
        "table": table,
        "tableCell": tableCell,
        "tableRow": tableRow,
        "commandPalette": commandPalette,
        "contextMenu": contextMenu,
        "dialog": dialog,
        "emojiPicker": emojiPicker,
        "lightbox": lightbox,
        "menu": menu,
        "popover": popover,
        "sheet": sheet,
        "toast": toast,
        "tooltip": tooltip,
        "action": action,
        "actionBar": actionBar,
        "disclosure": disclosure,
        "ext": ext,
        "item": item,
        "navigation": navigation,
        "property": property,
        "screen": screen,
        "section": section,
        "splitView": splitView,
        "stepper": stepper,
        "tabBar": tabBar,
        "attachmentGrid": attachmentGrid,
        "embed": embed,
        "message": message,
        "reactionBar": reactionBar,
        "typingIndicator": typingIndicator,
    ]
}
