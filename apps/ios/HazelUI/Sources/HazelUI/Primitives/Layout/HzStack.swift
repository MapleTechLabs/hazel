import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). A flex column or row: its recipe's gap
// between children; `stretch` (the default) widens each child of a column to the column's width.
// Flags: `wrap` lets a row's children wrap onto more lines (`HzFlow`), `regularOnly` draws it only
// at the regular size class (the recipe hides it on a phone), `pinned` its recipe's pinned ground.
struct HzStack: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzInRow) private var inRow

    var body: some View {
        let _ = RenderCounter.record(node.id)
        let sizeClass = HazelTheme.SizeClass(horizontal)
        let options = node.options(["axis", "density", "align", "inset"])
        let flags = Set(["wrap", "regularOnly", "pinned"].filter { node[prop: $0]?.bool == true })
        let style = HazelTheme.Recipes.stack.style(options: options, flags: flags, sizeClass: sizeClass)
        // The recipe's `align`; `stretch` leaves it unset.
        let align = style.align.map(Self.name) ?? "stretch"
        if style.hidden == true {
            EmptyView()
        } else if style.layout == .row, style.wrap == true {
            HzFlow(spacing: style.gap ?? 0, lineSpacing: style.rowGap ?? style.gap ?? 0) {
                ChildrenView(tree: tree, node: node)
            }
            .hzInset(style)
            .environment(\.hzInRow, true)
            .hzFillWidth(!inRow)
        } else if style.layout == .row {
            HStack(alignment: Self.vertical(align), spacing: style.gap ?? 0) {
                ChildrenView(tree: tree, node: node)
            }
            .hzInset(style)
            .environment(\.hzInRow, true)
            .hzFillWidth(!inRow)
        } else {
            VStack(alignment: Self.horizontal(align), spacing: style.rowGap ?? 0) {
                ChildrenView(tree: tree, node: node).hzFillWidth(align == "stretch")
            }
            .hzInset(style)
            .environment(\.hzInRow, false)
            .hzFillWidth(!inRow, alignment: Self.frameAlignment(align))
        }
    }

    static func name(_ align: HazelTheme.Align) -> String {
        switch align {
        case .start: "start"
        case .center: "center"
        case .end: "end"
        }
    }

    static func horizontal(_ align: String) -> HorizontalAlignment {
        switch align {
        case "center": .center
        case "end": .trailing
        default: .leading
        }
    }

    static func frameAlignment(_ align: String) -> Alignment {
        switch align {
        case "center": .center
        case "end": .trailing
        default: .leading
        }
    }

    static func vertical(_ align: String) -> VerticalAlignment {
        switch align {
        case "center": .center
        case "end": .bottom
        default: .top
        }
    }
}
