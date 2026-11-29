import type { PageFixture } from "../page-fixture"
import { generalChannelId } from "../snapshot"
import { seedCall } from "../voice-seed"

/** The sidebar with four people in #general's voice call, Ada (the user) among them. */
const fixture: PageFixture = {
	seed: (server) => seedCall(server, generalChannelId, [1, 0, 2, 4]),
}

export default fixture
