import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { ChannelId, MessageId, OrganizationId, UserId } from "@hazel/schema"
import { Effect } from "effect"
import { HostedThreadPanelMessage as M, ThreadPanelWithViewer } from "./thread-panel-hosted"
import { ThreadPanelEvents } from "./ThreadPanel"

/** The thread panel outside a page (the call's chat): its rows' pictures open in its own viewer. */

const props = {
	threadChannelId: ChannelId.make("00000005-0000-4000-8000-0000000000aa"),
	messageId: MessageId.make("00000009-0000-4000-8000-000000000001"),
	parentChannelId: ChannelId.make("00000005-0000-4000-8000-000000000001"),
	organizationId: OrganizationId.make("00000002-0000-4000-8000-000000000001"),
	userId: UserId.make("00000001-0000-4000-8000-000000000001"),
	orgSlug: "hazel",
	ready: true,
	linked: false,
	cdnUrl: "https://cdn.test",
	linkPreviewUrl: "https://link-preview.test",
	nowMs: 0,
	windowFocused: true,
	isNaming: false,
	inCall: true,
}

const photo = (id: string) => ({
	id,
	kind: "image" as const,
	name: `${id}.png`,
	url: `https://cdn.test/${id}`,
})

describe("the call chat's viewer", () => {
	it.effect("a row's picture opens the panel's own viewer, which turns and closes", () =>
		Effect.map(Story.make(ThreadPanelWithViewer, props), (s) => {
			const items = [photo("a"), photo("b")]
			s.send(M.ReceivedEvent({ event: { _tag: "OpenMedia", items, index: 1 } }))
			assert.deepStrictEqual(s.model.viewer, { items, index: 1 })
			s.send(M.ChangedViewer({ index: 0 }))
			assert.strictEqual(s.model.viewer?.index, 0)
			s.send(M.DismissedViewer())
			assert.isNull(s.model.viewer)
		}),
	)

	it.effect("the panel's own requests still reach the call", () =>
		Effect.map(Story.make(ThreadPanelWithViewer, props), (s) => {
			s.send(M.RequestedClose()).emitted(ThreadPanelEvents.RequestedClose())
		}),
	)
})
