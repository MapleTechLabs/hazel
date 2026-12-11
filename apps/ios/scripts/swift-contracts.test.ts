import { describe, expect, it } from "vitest"
import { generateSwiftContracts, staleOutputs } from "./swift-contracts.ts"

describe("Swift contracts", () => {
	it("are current with the @hazel/domain schemas (bun run --cwd apps/ios contracts:generate)", () => {
		expect(staleOutputs()).toEqual([])
	})

	it("send a required nullable field as null and leave an optional one out", () => {
		const swift = generateSwiftContracts()
		expect(swift).toContain("try container.encode(replyToMessageId, forKey: .replyToMessageId)")
		expect(swift).toContain("try container.encodeIfPresent(clientNonce, forKey: .clientNonce)")
	})
})
