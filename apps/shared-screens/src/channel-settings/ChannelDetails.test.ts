import { Scene } from "@effect/ui/testing"
import { ChannelId } from "@hazel/schema"
import { describe, expect, test } from "vitest"
import { link } from "../auth/testing/locators"
import { ChannelDetails } from "./ChannelDetails"

const channelId = ChannelId.make("00000000-0000-4000-8000-000000000001")

/** A phone pushes the details with the system's back; a stacked browser has none, so the page draws it. */
describe("channel details", () => {
	test("a host with no back of its own gets a way back to the channel", () => {
		const s = Scene.start(ChannelDetails, { orgSlug: "acme", channelId, backHref: "/acme/chat/c" })
		expect(s.get(link("Back to channel")).props?.["href"]).toBe("/acme/chat/c")
	})

	test("a host with its own back draws none", () => {
		Scene.start(ChannelDetails, { orgSlug: "acme", channelId })
			.expect(link("Back to channel"))
			.toBeAbsent()
	})
})
