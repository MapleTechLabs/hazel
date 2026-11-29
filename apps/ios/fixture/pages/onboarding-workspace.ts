import type { PageFixture } from "../page-fixture"
import { adaUserId, organizationMemberRows, organizationRows, orgId } from "../snapshot"
import { notOnboardedRpcs } from "./onboarding"

/**
 * `/onboarding?step=workspace`: Ada, not onboarded, has no workspace yet (her membership is gone),
 * so the creator flow has the step that makes one, started from the company at her email's domain
 * (`organization.suggestion`). `organization.create` answers with the new
 * workspace; its membership never syncs here, as on a slow connection.
 */
/** A stand-in for the company's logo, inline so the offline build draws it. */
const LOGO = `data:image/svg+xml,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#0f766e"/><circle cx="32" cy="32" r="14" fill="none" stroke="#fff" stroke-width="5"/><circle cx="32" cy="32" r="4" fill="#fff"/></svg>',
)}`

const fixture: PageFixture = {
	rpcs: {
		...notOnboardedRpcs,
		// Ada's address is at a company's domain: the server suggests its workspace.
		"organization.suggestion": () => ({
			domain: "analyticalengines.dev",
			name: "Analytical Engines",
			logoUrl: LOGO,
			employeeRange: "11-50",
		}),
		"organization.create": (payload) => ({
			data: {
				...organizationRows[0],
				id: "00000001-0000-4000-8000-0000000000b1",
				name: payload.name,
				slug: payload.slug,
				logoUrl: payload.logoUrl ?? null,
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
