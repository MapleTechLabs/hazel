import SwiftUI

/// `ts:attachmentGrid` (lane S5): media in a mosaic, then file cards; `removable` adds remove buttons.
struct HzAttachmentGrid: View {
    nonisolated static let mediaOverflow: HostFeature = .mediaOverflow

    let tree: Tree
    let node: Node

    var overflowCount: Int? {
        guard let number = node[prop: "more"]?.number, let count = Int(exactly: number), count > 0 else { return nil }
        return count
    }

    @discardableResult
    func showAll() -> Bool {
        guard tree.node(node.id) === node, overflowCount != nil, tree.handles(node.id, "pressMore") else { return false }
        return tree.fire(node.id, "pressMore")
    }

    var body: some View {
        let list = (node[prop: "attachments"]?.array ?? []).compactMap(RowData.attachment)
        let removable = node[prop: "removable"]?.bool ?? false
        VStack(alignment: .leading) {
            LeafView(tree: tree, node: node, fills: false) { RowRenderer.attachmentGrid(list, removable: removable, $0) }
            ForEach(node[prop: "attachments"]?.array ?? [], id: \.self) { value in
                if let file = RowData.attachment(value) {
                    if value.object?["failed"]?.bool == true, tree.handles(node.id, "retry") {
                        Button("Retry \(file.name)") { tree.fire(node.id, "retry", ["id": .string(file.id)]) }
                    } else if tree.handles(node.id, "download") {
                        Button("Download \(file.name)") { tree.fire(node.id, "download", ["id": .string(file.id)]) }
                    }
                }
            }
            if let more = overflowCount, tree.handles(node.id, "pressMore") {
                Button("+\(more) See all") { showAll() }
            }
        }
    }
}
