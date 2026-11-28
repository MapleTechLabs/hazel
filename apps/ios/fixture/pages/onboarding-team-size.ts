import type { PageFixture } from "../page-fixture"
import { organizationRows, orgId } from "../snapshot"
import { notOnboarded } from "./onboarding"

/**
 * The creator flow's steps (team size, import, invite): Ada, not onboarded, in a workspace with no
 * slug yet, so she is its creator (8 steps). Shared with `onboarding-import.ts` and `onboarding-invite.ts`.
 */
export const creator: PageFixture = {
	...notOnboarded,
	seed: (server) => {
		server.write(
			"org",
			orgId,
			"organizations",
			organizationRows.map((row) => ({ ...row, slug: null })),
		)
	},
}

export default creator
