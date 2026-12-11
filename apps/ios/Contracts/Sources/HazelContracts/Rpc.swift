import Foundation

/// One RPC of the API's `POST /rpc` (`effect/rpc`'s NDJSON protocol): its tag and the shapes the
/// generated namespaces (`Contracts.generated.swift`) give it.
public protocol RpcContract {
    associatedtype Payload: Codable & Sendable
    associatedtype Success: Codable & Sendable
    associatedtype ErrorTag: OpenStringEnum
    static var tag: String { get }
}

/// A schema's string literals as an open set (generated): the values it names now (`known`), and any
/// other a newer api sends, which an older app still decodes.
public protocol OpenStringEnum: RawRepresentable, Codable, Sendable, Hashable where RawValue == String {
    init(rawValue: String)
    static var known: [Self] { get }
}

/// A request line: `{"_tag":"Request","id","tag","payload","headers":[]}`.
public struct RpcRequest<Contract: RpcContract>: Codable, Sendable {
    public var id: String
    public var payload: Contract.Payload

    public init(id: String = "1", payload: Contract.Payload) {
        self.id = id
        self.payload = payload
    }

    enum CodingKeys: String, CodingKey {
        case tag = "_tag", id, rpc = "tag", payload, headers
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let tag = try container.decode(String.self, forKey: .tag)
        let rpc = try container.decode(String.self, forKey: .rpc)
        guard tag == "Request", rpc == Contract.tag else {
            throw DecodingError.dataCorruptedError(forKey: .rpc, in: container, debugDescription: "not a \(Contract.tag) request")
        }
        id = try container.decode(String.self, forKey: .id)
        payload = try container.decode(Contract.Payload.self, forKey: .payload)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode("Request", forKey: .tag)
        try container.encode(id, forKey: .id)
        try container.encode(Contract.tag, forKey: .rpc)
        try container.encode(payload, forKey: .payload)
        try container.encode([[String]](), forKey: .headers)
    }

    /// The request as one NDJSON line.
    public func line() throws -> Data {
        var data = try JSONEncoder().encode(self)
        data.append(0x0A)
        return data
    }
}

/// How an RPC ended, from its `Exit` line. The success value is not read: an answer the app has no
/// use for must not turn a success into a failure.
public enum RpcOutcome<Contract: RpcContract>: Sendable {
    case success
    /// A failure with its error's tag (nil when the error has none).
    case failure(Contract.ErrorTag?)
    /// A defect or an interruption.
    case defect
}

extension RpcOutcome: Decodable {
    private struct Line: Decodable {
        let _tag: String
        let exit: Exit?
    }

    private struct Exit: Decodable {
        let _tag: String
        let cause: [Reason]?
    }

    private struct Reason: Decodable {
        let _tag: String
        let error: Tagged?
    }

    private struct Tagged: Decodable {
        let _tag: String?
    }

    public init(from decoder: any Decoder) throws {
        let line = try Line(from: decoder)
        guard line._tag == "Exit", let exit = line.exit else {
            throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "not an Exit line"))
        }
        if exit._tag == "Success" {
            self = .success
            return
        }
        guard let fail = exit.cause?.first(where: { $0._tag == "Fail" }) else {
            self = .defect
            return
        }
        self = .failure(fail.error?._tag.map(Contract.ErrorTag.init(rawValue:)))
    }

    /// The outcome in an answer's NDJSON lines: the first `Exit`, nil when there is none.
    public static func of(_ data: Data) -> RpcOutcome? {
        let decoder = JSONDecoder()
        for line in data.split(separator: 0x0A) {
            if let outcome = try? decoder.decode(RpcOutcome.self, from: Data(line)) { return outcome }
        }
        return nil
    }
}

extension RpcOutcome {
    /// Whether the outcome is a success.
    public var succeeded: Bool {
        if case .success = self { return true }
        return false
    }
}

/// A JSON `null`: what a `Void` success encodes as.
public struct JSONNull: Codable, Sendable, Equatable, Hashable {
    public init() {}

    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        guard container.decodeNil() else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "expected null")
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encodeNil()
    }
}

/// Any JSON: for a schema no Swift type states (an open record, a union of shapes).
public enum JSONValue: Codable, Sendable, Equatable, Hashable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else {
            self = .object(try container.decode([String: JSONValue].self))
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case let .bool(value): try container.encode(value)
        case let .number(value): try container.encode(value)
        case let .string(value): try container.encode(value)
        case let .array(value): try container.encode(value)
        case let .object(value): try container.encode(value)
        }
    }
}
