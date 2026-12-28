import Foundation
import Observation
import os

/// One node of the tree. Each is its own observable object, so a view that reads one node
/// re-evaluates only when that node's props, text or children change (G8).
@Observable
@MainActor
public final class Node {
    public let id: NodeId
    public let tag: String
    public internal(set) var props: [String: JSONValue] = [:]
    public internal(set) var text: String = ""
    public internal(set) var children: [NodeId] = []
    public internal(set) var events: Set<String> = []
    /// Parents that present from a child control can observe its press without
    /// installing a competing gesture or sending a second event to the model.
    fileprivate(set) var pressCount = 0
    @ObservationIgnored public internal(set) var parent: NodeId?

    init(id: NodeId, tag: String) {
        self.id = id
        self.tag = tag
    }

    public subscript(prop key: String) -> JSONValue? { props[key] }
}

public enum TreeError: Error, Equatable {
    case outOfOrder(expected: Int, got: Int)
    case unknownNode(NodeId)
    case duplicateNode(NodeId)
    case invalidStructure(NodeId)
    /// A `reset` batch holds the tree as it is: styles, creates, props, text, events, inserts, detaches, commands.
    case removeInReset(NodeId)
    case duplicateStyle(Int)
    /// A `style` prop names a style no `style` op declared.
    case unknownStyle(JSONValue)
}

/// What a command handler throws to answer `ok: false`; the message is the reply's result.
public struct CommandError: Error, Equatable, Sendable {
    public let message: String
    public init(_ message: String) { self.message = message }
}

/// A primitive's answer to one command (`focus`, `blur`, `scrollTo`, `measure`, `select`): the
/// reply's result, or a thrown `CommandError` for `ok: false`.
public typealias CommandHandler = @MainActor (_ name: CommandName, _ args: JSONValue) async throws -> JSONValue

/// The native side of the tree. The node table itself is not observed: views hold their `Node`
/// and look children up only when a parent's `children` changes.
@MainActor
public final class Tree {
    public static let rootId: NodeId = 0
    static let log = Logger(subsystem: "sh.hazel.ui", category: "tree")

    private var nodes: [NodeId: Node]
    /// Kept-alive subtrees outside the tree (`detach`), until reinserted or removed.
    public private(set) var detached: Set<NodeId> = []
    public private(set) var lastSeq = 0
    /// The styles by the numbers the script gave them (`style` ops); a `reset` batch declares them again.
    private var styles: [Int: JSONValue] = [:]
    /// Nodes whose props, text or children the last batch changed (a removed node's parent counts).
    public private(set) var touched: Set<NodeId> = []

    /// Where `fire` and `reply` go (`TreeHost` sends them to `__hazel.receive`). Unset, they are dropped.
    public var outbound: (@MainActor (Inbound) -> Void)?
    /// How long a command waits for its node's view to register a handler before it fails.
    public var commandTimeout: Duration = .seconds(2)

    private struct Handler {
        let token: UUID
        let run: CommandHandler
    }

    private struct PendingCommand {
        let request: Int
        let name: CommandName
        let args: JSONValue
    }

    private struct Active {
        let owner: NodeId
        let token: UUID
        let task: Task<Void, Never>
    }
    private var running: [Int: Active] = [:]
    private var handlers: [NodeId: Handler] = [:]
    /// Nodes a view keeps past their removal (an exiting toast), and the held ones already removed.
    private var holds: [NodeId: Int] = [:]
    private var retired: Set<NodeId> = []
    /// Commands whose node has no handler yet (its view has not appeared), oldest first.
    private var waiting: [NodeId: [PendingCommand]] = [:]

    public init() {
        nodes = [Tree.rootId: Node(id: Tree.rootId, tag: "#root")]
    }

    public var root: Node { nodes[Tree.rootId]! }
    public var count: Int { nodes.count }
    public func node(_ id: NodeId) -> Node? { nodes[id] }

    /// Shadow only the changed edges. Reads walk through the shadow into the committed graph.
    /// No Observation writes, command dispatch, hold release or responder changes during validation.
    /// Returns the style table after the batch: numbers are never reused, so its ops can all read it.
    private func validate(_ batch: Batch) throws -> [Int: JSONValue] {
        var styles = batch.reset ? [:] : self.styles
        var created = Set<NodeId>(), removed = Set<NodeId>(), unlinked = Set<NodeId>()
        var parents: [NodeId: NodeId] = [:]
        var requests = Set(waiting.values.flatMap { $0.map(\.request) })
        func exists(_ id: NodeId) -> Bool {
            id == Self.rootId || created.contains(id) || (!batch.reset && nodes[id] != nil)
        }
        func parent(_ id: NodeId) -> NodeId? {
            if let next = parents[id] { return next }
            return batch.reset || created.contains(id) || unlinked.contains(id) ? nil : nodes[id]?.parent
        }
        func check(_ id: NodeId, excluding child: NodeId? = nil) throws {
            var next: NodeId? = id
            while let at = next {
                guard exists(at), !removed.contains(at), batch.reset || !retired.contains(at) else { throw TreeError.unknownNode(at) }
                if at == child { throw TreeError.invalidStructure(at) }
                next = parent(at)
            }
        }
        for op in batch.ops {
            switch op {
            case let .create(id, _):
                guard id > 0, !exists(id) else { throw TreeError.duplicateNode(id) }
                created.insert(id)
            case let .insert(owner, id, before):
                guard id != Self.rootId else { throw TreeError.invalidStructure(id) }
                try check(id)
                try check(owner, excluding: id)
                if let before {
                    try check(before)
                    guard before != id, parent(before) == owner else { throw TreeError.invalidStructure(before) }
                }
                parents[id] = owner
            case let .detach(id):
                try check(id)
                guard id != Self.rootId else { throw TreeError.invalidStructure(id) }
                parents[id] = nil
                unlinked.insert(id)
            case let .remove(id):
                if batch.reset { throw TreeError.removeInReset(id) }
                try check(id)
                guard id != Self.rootId else { throw TreeError.invalidStructure(id) }
                removed.insert(id)
            case let .command(request, id, _, _):
                try check(id)
                guard requests.insert(request).inserted, running[request] == nil else { throw TreeError.invalidStructure(id) }
            case let .props(id, changed):
                try check(id)
                if let style = changed["style"], style != .null { _ = try Self.resolve(style: style, in: styles) }
            case let .style(number, declared):
                guard number > 0, styles[number] == nil else { throw TreeError.duplicateStyle(number) }
                styles[number] = declared
            case let .text(id, _), let .events(id, _): try check(id)
            }
        }
        return styles
    }

    /// The style a prop names (a number, or `{s, d}`) in the number's place, as `tree.ts` `styleOf` reads
    /// it. One written out whole (`{e}`) stays as it is.
    private static func resolve(style: JSONValue, in styles: [Int: JSONValue]) throws -> JSONValue {
        if style.object?["e"] != nil { return style }
        let name = style.object.map { $0["s"] ?? .null } ?? style
        guard let number = name.number.flatMap({ Int(exactly: $0) }), var known = styles[number]?.object else {
            throw TreeError.unknownStyle(name)
        }
        if let set = style.object?["d"] { known["d"] = set }
        return .object(known)
    }

    private static func merge(_ changed: [String: JSONValue], into props: inout [String: JSONValue], styles: [Int: JSONValue]) throws {
        for (key, value) in changed {
            if value == .null { props.removeValue(forKey: key) }
            else { props[key] = key == "style" ? try resolve(style: value, in: styles) : value }
        }
    }

    /// Applies one batch. Batches must arrive in sequence: a gap means the tree is wrong. Commands run
    /// after the batch's tree ops, so a command may target a node the same batch created. A `reset`
    /// batch replaces the whole tree and can skip a gap. It must still be newer: the resync
    /// request reports our last accepted sequence, and the sender increments its own.
    public func apply(_ batch: Batch) throws {
        guard batch.seq > lastSeq else { throw TreeError.outOfOrder(expected: lastSeq + 1, got: batch.seq) }
        let declared = try validate(batch)
        if batch.reset { return try applyReset(batch, styles: declared) }
        guard batch.seq == lastSeq + 1 else { throw TreeError.outOfOrder(expected: lastSeq + 1, got: batch.seq) }
        styles = declared
        touched.removeAll(keepingCapacity: true)
        var commands: [(NodeId, PendingCommand)] = []
        for op in batch.ops {
            if case let .command(request, id, name, args) = op {
                _ = try lookup(id)
                commands.append((id, PendingCommand(request: request, name: name, args: args)))
            } else {
                try apply(op)
            }
        }
        lastSeq = batch.seq
        for (id, command) in commands { dispatch(id, command) }
    }

    private func apply(_ op: Op) throws {
        switch op {
        case let .create(id, tag):
            guard nodes[id] == nil else { throw TreeError.duplicateNode(id) }
            nodes[id] = Node(id: id, tag: tag)
        case let .props(id, changed):
            let node = try lookup(id)
            var next = node.props
            try Self.merge(changed, into: &next, styles: styles)
            // One write per op, and none when nothing differs, so observers fire once or not at all.
            if next != node.props {
                node.props = next
                touched.insert(id)
            }
        case let .text(id, text):
            let node = try lookup(id)
            if node.text != text {
                node.text = text
                touched.insert(id)
            }
        case let .insert(parentId, id, before):
            let parent = try lookup(parentId)
            let child = try lookup(id)
            unlink(child)
            let index = before.flatMap { parent.children.firstIndex(of: $0) } ?? parent.children.count
            parent.children.insert(id, at: index)
            child.parent = parentId
            touched.insert(parentId)
        case let .remove(id):
            let node = try lookup(id)
            unlink(node)
            free(node)
        case let .events(id, names):
            let node = try lookup(id)
            let next = Set(names)
            if node.events != next { node.events = next }
        case let .detach(id):
            let node = try lookup(id)
            unlink(node)
            detached.insert(id)
        case .command, .style:
            break
        }
    }

    /// The whole tree again, after Swift refused a batch (`TreeHost` asked for it with `resync`). It is
    /// read in full before anything changes, so a bad one leaves the tree as it was. A node that is
    /// still there with the same tag is the same `Node`, its fields set to the batch's: its view, its
    /// command handler, a toast or sheet showing it and the scroll around it all stay. The rest are freed.
    private func applyReset(_ batch: Batch, styles declared: [Int: JSONValue]) throws {
        var kept: [NodeId: Node] = [Tree.rootId: root]
        var props: [NodeId: [String: JSONValue]] = [:]
        var texts: [NodeId: String] = [:]
        var events: [NodeId: Set<String>] = [:]
        var children: [NodeId: [NodeId]] = [:]
        var parents: [NodeId: NodeId] = [:]
        var detachedNext: Set<NodeId> = []
        var commands: [(NodeId, PendingCommand)] = []
        func known(_ id: NodeId) throws {
            guard kept[id] != nil else { throw TreeError.unknownNode(id) }
        }
        func unlink(_ id: NodeId) {
            detachedNext.remove(id)
            if let parent = parents.removeValue(forKey: id) { children[parent]?.removeAll { $0 == id } }
        }
        for op in batch.ops {
            switch op {
            case let .create(id, tag):
                guard kept[id] == nil else { throw TreeError.duplicateNode(id) }
                if let old = nodes[id], old.tag == tag, !retired.contains(id) { kept[id] = old } else { kept[id] = Node(id: id, tag: tag) }
            case let .props(id, changed):
                try known(id)
                var next = props[id] ?? [:]
                try Self.merge(changed, into: &next, styles: declared)
                props[id] = next
            case let .text(id, text):
                try known(id)
                texts[id] = text
            case let .events(id, names):
                try known(id)
                events[id] = Set(names)
            case let .insert(parentId, id, before):
                try known(parentId)
                try known(id)
                unlink(id)
                var list = children[parentId] ?? []
                list.insert(id, at: before.flatMap { list.firstIndex(of: $0) } ?? list.count)
                children[parentId] = list
                parents[id] = parentId
            case let .remove(id):
                throw TreeError.removeInReset(id)
            case let .detach(id):
                try known(id)
                unlink(id)
                detachedNext.insert(id)
            case let .command(request, id, name, args):
                try known(id)
                commands.append((id, PendingCommand(request: request, name: name, args: args)))
            case .style:
                break
            }
        }

        styles = declared
        touched.removeAll(keepingCapacity: true)
        // A held node the batch drops (an exiting toast) stays readable with its subtree until its
        // holder lets go, as after a `remove`. A node the batch keeps is no longer in that subtree at
        // any depth, so releasing the hold never frees it.
        var lingering: Set<NodeId> = []
        func linger(_ node: Node) {
            node.children.removeAll { kept[$0] != nil }
            lingering.insert(node.id)
            for child in node.children {
                if let next = nodes[child] { linger(next) }
            }
        }
        // Only the outermost: a held node inside another is retired when that one's release frees it,
        // as `free` does after a `remove`.
        // One owner per id: when the batch creates a node for an id still held (JS never reuses ids, so
        // only a defect does this), the batch's node owns it and the old hold ends, so a later
        // `release` never frees the new node.
        for id in Array(holds.keys) where kept[id] != nil && kept[id] !== nodes[id] {
            holds.removeValue(forKey: id)
            retired.remove(id)
        }
        let held = Set(nodes.keys.filter { kept[$0] == nil && holds[$0] != nil })
        // The walk stops at a node the batch keeps, as `linger` does: above it is not this subtree.
        func insideHeld(_ node: Node) -> Bool {
            var at = node.parent
            while let id = at, let parent = nodes[id], kept[id] !== parent {
                if held.contains(id) { return true }
                at = parent.parent
            }
            return false
        }
        let outermost = held.compactMap { nodes[$0] }.filter { !insideHeld($0) }
        for node in outermost {
            node.parent = nil
            retired.insert(node.id)
            linger(node)
        }
        // A hold preserves rendering only. Commands belong to the active tree,
        // including a child moved out of a held subtree by this reset.
        for (id, node) in nodes where kept[id] !== node { retireCommands(id) }
        var table = kept
        for id in lingering where table[id] == nil { table[id] = nodes[id] }
        nodes = table
        // Only what differs is written, so a view whose node did not change is not drawn again.
        for (id, node) in kept {
            node.parent = parents[id]
            let nextProps = props[id] ?? [:]
            if node.props != nextProps { node.props = nextProps; touched.insert(id) }
            let nextText = texts[id] ?? ""
            if node.text != nextText { node.text = nextText; touched.insert(id) }
            let nextEvents = events[id] ?? []
            if node.events != nextEvents { node.events = nextEvents }
            let nextChildren = children[id] ?? []
            if node.children != nextChildren { node.children = nextChildren; touched.insert(id) }
        }
        detached = detachedNext
        lastSeq = batch.seq
        for (id, command) in commands { dispatch(id, command) }
    }

    private func lookup(_ id: NodeId) throws -> Node {
        guard let node = nodes[id] else { throw TreeError.unknownNode(id) }
        return node
    }

    private func unlink(_ node: Node) {
        detached.remove(node.id)
        guard let parentId = node.parent else { return }
        touched.insert(parentId)
        if let parent = nodes[parentId], let index = parent.children.firstIndex(of: node.id) {
            parent.children.remove(at: index)
        }
        node.parent = nil
    }

    private func retireCommands(_ id: NodeId) {
        cancelCommands(id)
        handlers.removeValue(forKey: id)
        for command in waiting.removeValue(forKey: id) ?? [] {
            reply(command.request, ok: false, .string("node \(id) was removed"))
        }
    }

    private func free(_ node: Node, heldByAncestor: Bool = false) {
        retireCommands(node.id)
        // Only the outermost hold is retired. Its children remain readable for
        // the exit animation, but none can finish or acquire a command.
        let retained = heldByAncestor || holds[node.id] != nil
        if retained && !heldByAncestor {
            node.parent = nil
            retired.insert(node.id)
        }
        for child in node.children {
            if let c = nodes[child] { free(c, heldByAncestor: retained) }
        }
        guard !retained else { return }
        nodes.removeValue(forKey: node.id)
        detached.remove(node.id)
    }

    // MARK: holds

    /// Keeps `id` and its subtree readable after a batch removes it, until `release`: the web's
    /// `onRemoved` linger, so an overlay's exit motion still draws its content.
    public func hold(_ id: NodeId) {
        guard nodes[id] != nil else { return }
        holds[id, default: 0] += 1
    }

    /// Ends one `hold`; a held node the tree already removed is freed now.
    public func release(_ id: NodeId) {
        guard let count = holds[id] else { return }
        if count > 1 { holds[id] = count - 1; return }
        holds.removeValue(forKey: id)
        if retired.remove(id) != nil, let node = nodes[id] { free(node) }
    }

    /// Whether `id` is out of the tree and kept only by a hold.
    public func isRetired(_ id: NodeId) -> Bool { retired.contains(id) }

    /// Descendants of a held row stay readable but cannot receive actions.
    func insideRetiredSubtree(_ id: NodeId) -> Bool {
        var current: NodeId? = id
        while let at = current {
            if retired.contains(at) { return true }
            current = nodes[at]?.parent
        }
        return false
    }

    /// The last activated bitmap list can resolve its own run from live row geometry.
    /// A weak lookup is scoped to this tree, never the process or a cached screen rect.
    var activeListRun: ((String,Int) -> CGRect?)?

    // MARK: events

    /// Whether `event` on `id` reaches a handler: the JS host looks it up on the node, then its
    /// ancestors (`host.ts` `fire`).
    public func handles(_ id: NodeId, _ event: String) -> Bool {
        var at = nodes[id]
        while let node = at {
            if node.events.contains(event) { return true }
            at = node.parent.flatMap { nodes[$0] }
        }
        return false
    }

    /// Sends `["fire", id, event, payload, lastSeq]`. Returns whether some node on the way up declared
    /// the event; it is sent either way, since JS decides.
    @discardableResult
    public func fire(_ id: NodeId, _ event: String, _ payload: JSONValue = .object([:])) -> Bool {
        guard !insideRetiredSubtree(id), let node = nodes[id] else { return false }
        if event == "press" { node.pressCount &+= 1 }
        outbound?(.fire(id: id, event: event, payload: payload, seq: lastSeq))
        return handles(id, event)
    }

    // MARK: commands

    /// Registers the view's command handler for `id` and runs any commands waiting for it. Returns a
    /// token for `removeCommandHandler`, so a view that went away cannot clear its successor's handler.
    @discardableResult
    public func setCommandHandler(_ id: NodeId, _ run: @escaping CommandHandler) -> UUID {
        let token = UUID()
        cancelCommands(id)
        handlers[id] = Handler(token: token, run: run)
        for command in waiting.removeValue(forKey: id) ?? [] { dispatch(id, command) }
        return token
    }

    public func removeCommandHandler(_ id: NodeId, token: UUID) {
        if handlers[id]?.token == token { handlers.removeValue(forKey: id); cancelCommands(id) }
    }

    /// Exactly one reply per request: from the handler, or a failure when the node is removed or no
    /// handler appears within `commandTimeout`.
    private func dispatch(_ id: NodeId, _ command: PendingCommand) {
        guard nodes[id] != nil, !insideRetiredSubtree(id) else {
            reply(command.request, ok: false, .string("node \(id) was removed"))
            return
        }
        guard let handler = handlers[id] else {
            waiting[id, default: []].append(command)
            let timeout = commandTimeout
            Task { [weak self] in
                try? await Task.sleep(for: timeout)
                self?.expire(id, command.request)
            }
            return
        }
        let request = command.request
        let timeout = commandTimeout
        let invocation = UUID()
        let task = Task { [weak self] in
            guard let self, !Task.isCancelled else { return }
            do {
                guard self.handlers[id]?.token == handler.token else { throw CommandError("view replaced") }
                let result = try await handler.run(command.name, command.args)
                guard self.handlers[id]?.token == handler.token else { throw CommandError("view replaced") }
                self.finish(request, invocation, ok: true, result)
            } catch {
                self.finish(request, invocation, ok: false, .string((error as? CommandError)?.message ?? "command cancelled"))
            }
        }
        running[request] = Active(owner: id, token: invocation, task: task)
        Task { [weak self] in
            try? await Task.sleep(for: timeout)
            guard self?.running[request]?.token == invocation else { return }
            self?.running[request]?.task.cancel()
            self?.finish(request, invocation, ok: false, .string("timedOut"))
        }
    }

    private func cancelCommands(_ id: NodeId) {
        for (request, work) in running where work.owner == id {
            work.task.cancel()
            finish(request, work.token, ok: false, .string("view removed"))
        }
    }

    private func finish(_ request: Int, _ token: UUID, ok: Bool, _ result: JSONValue) {
        guard running[request]?.token == token else { return }
        running.removeValue(forKey: request)
        reply(request, ok: ok, result)
    }

    /// Next stays within the current screen or presented form. A field in a
    /// dismissing sheet can still have a mounted command handler for a frame.
    private func nextField(after id: NodeId) -> NodeId? {
        let fields: Set<String> = ["ts:textField", "ts:textArea", "ts:searchField"]
        let panels: Set<String> = ["ts:sheet", "ts:dialog", "ts:popover"]
        func boundary(_ node: Node) -> Bool { node.tag == "ts:screen" || panels.contains(node.tag) }

        var cursor = nodes[id]
        var scope: Node?
        while let node = cursor {
            if retired.contains(node.id) || (panels.contains(node.tag) && node.props["open"]?.bool == false) {
                return nil
            }
            if scope == nil, boundary(node) { scope = node }
            if node.id == Tree.rootId { break }
            cursor = node.parent.flatMap { nodes[$0] }
        }
        guard cursor?.id == Tree.rootId else { return nil }

        var seen = false
        func firstEligible(in node: Node) -> NodeId? {
            if node.id == id { seen = true }
            else if seen, fields.contains(node.tag), handlers[node.id] != nil,
                    node.props["disabled"]?.bool != true, node.props["readOnly"]?.bool != true {
                return node.id
            }
            for child in node.children {
                guard let next = nodes[child], !retired.contains(child), !boundary(next) else { continue }
                if let target = firstEligible(in: next) { return target }
            }
            return nil
        }
        return firstEligible(in: scope ?? root)
    }

    /// Returns true if focus was scheduled. Revalidate the route and owner on
    /// delivery, since a synchronous commit can replace either before the task runs.
    func focusNextField(after id: NodeId) -> Bool {
        guard let next = nextField(after: id), let handler = handlers[next] else { return false }
        Task { [weak self] in
            guard let self, self.handlers[next]?.token == handler.token,
                  self.nextField(after: id) == next else { return }
            _ = try? await handler.run(.focus, .null)
        }
        return true
    }

    private func expire(_ id: NodeId, _ request: Int) {
        guard var list = waiting[id], let index = list.firstIndex(where: { $0.request == request }) else { return }
        let command = list.remove(at: index)
        waiting[id] = list.isEmpty ? nil : list
        let tag = nodes[id]?.tag ?? "?"
        Self.log.error("command \(command.name.rawValue, privacy: .public) on \(tag, privacy: .public)#\(id): no handler")
        reply(request, ok: false, .string("\(tag) does not handle \(command.name.rawValue)"))
    }

    private func reply(_ request: Int, ok: Bool, _ result: JSONValue) {
        outbound?(.reply(request: request, ok: ok, result: result))
    }

    // MARK: reading

    /// The slot named `name` among `node`'s children (`ts:slot`, from `.leading(...)`, `.fallback(...)`).
    public func slot(_ name: String, of node: Node) -> Node? {
        for id in node.children {
            if let child = nodes[id], child.tag == "ts:slot", child.props["name"]?.string == name { return child }
        }
        return nil
    }

    /// `node`'s children that are not slots: what a container lays out.
    public func content(of node: Node) -> [Node] {
        node.children.compactMap { nodes[$0] }.filter { $0.tag != "ts:slot" }
    }

    /// The text under `node`: its own text, then its descendants' in order (what `ts:text` draws).
    public func text(of node: Node) -> String {
        node.children.reduce(into: node.text) { out, id in
            if let child = nodes[id] { out += text(of: child) }
        }
    }

    /// The tree under `id` as an indented outline, for goldens and debugging.
    public func outline(_ id: NodeId = Tree.rootId, depth: Int = 0) -> String {
        guard let node = nodes[id] else { return "" }
        var line = String(repeating: "  ", count: depth) + "\(node.tag)#\(node.id)"
        if !node.props.isEmpty {
            let parts = node.props.keys.sorted().map { "\($0)=\(WireText.describe(node.props[$0]!))" }
            line += " {" + parts.joined(separator: ",") + "}"
        }
        if !node.text.isEmpty { line += " \"\(node.text)\"" }
        if !node.events.isEmpty { line += " on[" + node.events.sorted().joined(separator: ",") + "]" }
        return ([line] + node.children.map { outline($0, depth: depth + 1) }).joined(separator: "\n")
    }
}
