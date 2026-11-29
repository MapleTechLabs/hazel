import type { PageFixture } from "../page-fixture"
import { channelIds, generalChannelId } from "../snapshot"
import { seedCall } from "../voice-seed"

/** The sidebar with two calls at once: three people in #general's, and one in the DM with Grace. */
const fixture: PageFixture = {
	seed: (server) => {
		seedCall(server, generalChannelId, [1, 2, 4])
		const graceDm = channelIds[8]
		if (graceDm !== undefined) seedCall(server, graceDm, [1])
	},
}

export default fixture
