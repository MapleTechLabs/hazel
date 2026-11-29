import type { PageFixture } from "../page-fixture"
import { adaUserId, organizationMemberRows, organizationRows, orgId } from "../snapshot"
import { notOnboardedRpcs } from "./onboarding"

/**
 * `/onboarding?step=workspace`: Ada, not onboarded, has no workspace yet (her membership is gone),
 * so the creator flow has the step that makes one. `organization.create` answers with the new
 * workspace; its membership never syncs here, as on a slow connection.
 */
const fixture: PageFixture = {
	rpcs: {
		...notOnboardedRpcs,
		"organization.create": (payload) => ({
			data: {
				...organizationRows[0],
				id: "00000001-0000-4000-8000-0000000000b1",
				name: payload.name,
				slug: payload.slug,
			},
			transactionId: "00000000-0000-4000-8000-0000000000ad",
		}),
	},
	seed: (server) => {
		const ada = organizationMemberRows.find((row) => row.userId === adaUserId)
		if (ada !== undefined) server.write("org", orgId, "organization_members", [], [ada.id])
	},
}

export default fixture
