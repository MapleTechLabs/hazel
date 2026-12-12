import Foundation
@testable import HazelContracts
import Testing

/// The goldens are what the `@hazel/domain` schemas encode (`scripts/swift-contracts.ts`): each one
/// decodes with the generated types, and encodes back to the same JSON, so Swift sends what the API
/// decodes and reads what it sends.
/// A success line's value, alone.
struct SuccessValue<S: Codable>: Codable { let value: S }

struct ContractTests {
    static func golden(_ name: String) throws -> Data {
        let url = try #require(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Goldens"))
        return try Data(contentsOf: url)
    }

    /// Decoded and encoded back, the same JSON (key order and number spelling aside).
    static func roundTrips<T: Codable>(_ type: T.Type, _ data: Data) throws {
        let value = try JSONDecoder().decode(T.self, from: data)
        let again = try JSONEncoder().encode(value)
        let expected = try JSONSerialization.jsonObject(with: data) as? NSObject
        let actual = try JSONSerialization.jsonObject(with: again) as? NSObject
        #expect(expected == actual, "\(T.self): \(String(decoding: again, as: UTF8.self))")
    }

    static func check<C: RpcContract>(_ contract: C.Type, _ name: String) throws {
        try roundTrips(RpcRequest<C>.self, golden("\(name).request"))
        let success = try golden("\(name).success")
        guard case .success = try JSONDecoder().decode(RpcOutcome<C>.self, from: success) else {
            Issue.record("\(name): the success golden is not a success")
            return
        }
        // The success value too, though the app does not read it.
        let line = try #require(try JSONSerialization.jsonObject(with: success) as? [String: Any])
        let exit = try #require(line["exit"] as? [String: Any])
        let value = try JSONSerialization.data(withJSONObject: ["value": exit["value"] ?? NSNull()])
        try roundTrips(SuccessValue<C.Success>.self, value)
        // The goldens are pretty-printed; on the wire each is one line.
        let failure = try JSONDecoder().decode(RpcOutcome<C>.self, from: golden("\(name).failure"))
        guard case let .failure(tag?) = failure, C.ErrorTag.known.contains(tag) else {
            Issue.record("\(name): the failure golden names no error the contract knows")
            return
        }
    }

    @Test func pushDeviceRegister() throws { try Self.check(PushDeviceRegister.self, "PushDeviceRegister") }
    @Test func pushDeviceUnregister() throws { try Self.check(PushDeviceUnregister.self, "PushDeviceUnregister") }
    @Test func clearNotifications() throws {
        try Self.check(ChannelMemberClearNotifications.self, "ChannelMemberClearNotifications")
    }
    @Test func messageCreate() throws { try Self.check(MessageCreate.self, "MessageCreate") }

    @Test(arguments: ["message", "call"])
    func push(_ name: String) throws {
        try Self.roundTrips(PushPayload.self, Self.golden("PushPayload.\(name)"))
        let userInfo = try #require(try JSONSerialization.jsonObject(with: Self.golden("PushPayload.\(name)")) as? [AnyHashable: Any])
        let payload = try #require(PushPayload(userInfo: userInfo))
        #expect(PushPayload.Hazel(userInfo: userInfo) == payload.hazel)
        #expect(PushPayload.Hazel(userInfo: payload.hazel.userInfo) == payload.hazel)
    }

    /// A value a newer api sends still decodes.
    @Test func unknownLiteral() throws {
        let json = #"{"aps":{"alert":{"title":"t","body":"b"},"sound":"default","thread-id":"c","category":"POLL"},"hazel":{"channelId":"c"}}"#
        let payload = try JSONDecoder().decode(PushPayload.self, from: Data(json.utf8))
        #expect(payload.aps.category?.rawValue == "POLL")
        #expect(PushPayload.Aps.Category.known.contains(payload.aps.category!) == false)
    }

    /// A required nullable field goes as `null`, an optional one that is nil is left out.
    @Test func nullsAndAbsences() throws {
        let payload = MessageCreate.Payload(
            channelId: "c", authorId: "u", content: "hi", embeds: nil, replyToMessageId: nil,
            threadChannelId: nil, deletedAt: nil
        )
        let json = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(payload)) as? [String: Any])
        #expect(json["replyToMessageId"] is NSNull)
        #expect(json["deletedAt"] is NSNull)
        #expect(json.keys.contains("clientNonce") == false)
    }

    @Test func outcomeOfAnAnswer() throws {
        let answer = "{\"_tag\":\"Chunk\"}\n{\"_tag\":\"Exit\",\"requestId\":\"1\",\"exit\":{\"_tag\":\"Failure\",\"cause\":[{\"_tag\":\"Die\",\"defect\":\"boom\"}]}}\n"
        guard case .defect = RpcOutcome<PushDeviceUnregister>.of(Data(answer.utf8)) else {
            Issue.record("a defect")
            return
        }
    }
}
