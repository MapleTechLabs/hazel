import type { PageFixture } from "../page-fixture"
import { generalChannelId } from "../snapshot"
import { seedCall } from "../voice-seed"

/** The sidebar with one person (Grace) in #general's voice call. */
const fixture: PageFixture = {
	seed: (server) => seedCall(server, generalChannelId, [{ person: 1, provider: "livekit" }]),
}

export default fixture
