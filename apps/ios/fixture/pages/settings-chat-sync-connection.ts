import { orgId } from "../snapshot"
import type { PageFixture } from "../page-fixture"
import chatSync from "./settings-chat-sync"

/**
 * `/hazel/settings/chat-sync/<Linear>`: the synced Slack workspace of the chat sync list, two links
 * (#general both ways, #engineering paused, into Slack only) and its channels for the link dialog.
 */
const now = "2026-11-26T15:00:00.000Z"
const linearId = "0000000d-0000-4000-8000-000000000001"

const link = (n: number, channel: number, external: string, direction: string, isActive: boolean) => ({
	id: `0000000e-0000-4000-8000-00000000000${n}`,
	syncConnectionId: linearId,
	hazelChannelId: `00000005-0000-4000-8000-00000000000${channel}`,
	externalChannelId: `C0LINK${n}`,
	externalChannelName: external,
	direction,
	isActive,
	settings: null,
	lastSyncedAt: null,
	createdAt: now,
	updatedAt: null,
	deletedAt: null,
})

const slackChannel = (n: number, name: string) => ({
	id: `C0LINK${n}`,
	name,
	isPrivate: false,
	isMember: true,
})

const fixture: PageFixture = {
	rpcs: {
		...chatSync.rpcs,
		"chatSync.channelLink.list": (payload) => ({
			data:
				payload.syncConnectionId === linearId
					? [
							link(1, 1, "eng-general", "both", true),
							link(2, 2, "eng-builds", "hazel_to_external", false),
						]
					: [],
		}),
	},
	http: {
		[`/integrations/resources/${orgId}/slack/channels`]: () => ({
			workspace: { id: "W0FIXTURE1", name: "Linear" },
			channels: [
				slackChannel(1, "eng-general"),
				slackChannel(2, "eng-builds"),
				slackChannel(3, "design"),
			],
		}),
	},
}

export default fixture
