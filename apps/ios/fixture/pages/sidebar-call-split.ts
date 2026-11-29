import type { PageFixture } from "../page-fixture"
import { channelIds, generalChannelId } from "../snapshot"
import { seedCall } from "../voice-seed"

/**
 * The sidebar with #general's call split across the two providers (its people do not hear each
 * other, so each provider is its own row), and a call in the DM with Grace.
 */
const fixture: PageFixture = {
	seed: (server) => {
		seedCall(server, generalChannelId, [
			{ person: 1, provider: "livekit" },
			{ person: 2, provider: "livekit" },
			{ person: 4, provider: "realtimekit" },
		])
		const graceDm = channelIds[8]
		if (graceDm !== undefined) seedCall(server, graceDm, [{ person: 1, provider: "livekit" }])
	},
}

export default fixture
