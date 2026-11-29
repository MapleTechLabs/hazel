import { Schema } from "effect"
import * as CurrentUser from "../../../../packages/domain/src/current-user"
import { currentUser } from "../offline-session"
import { adaUserId, orgId, organizationMemberRows, userRows } from "../snapshot"
import type { PageFixture } from "../page-fixture"

/**
 * `/onboarding` on its welcome step: Ada has not finished onboarding. Here she joined the fixture
 * org as a member (someone else's workspace), so she gets the invited flow ("Welcome to Hazel Labs").
 */
const encode = Schema.encodeSync(Schema.toCodecJson(CurrentUser.Schema))

/** Her `user.me`, not onboarded yet, and the saves the steps make. */
export const notOnboardedRpcs: NonNullable<PageFixture["rpcs"]> = {
	"user.me": () => encode(new CurrentUser.Schema({ ...currentUser, isOnboarded: false })),
	// The profile and time zone steps save through `user.update`: Ada's row with the change.
	"user.update": (payload) => ({
		data: { ...userRows.find((row) => row.id === adaUserId), ...payload },
		transactionId: "00000000-0000-4000-8000-0000000000ac",
	}),
}

/** Shared with the other invited-flow pages (`onboarding-profile.ts`, role, theme, time zone). */
export const notOnboarded: PageFixture = {
	rpcs: notOnboardedRpcs,
	seed: (server) => {
		const ada = organizationMemberRows.find((row) => row.userId === adaUserId)
		if (ada !== undefined)
			server.write("org", orgId, "organization_members", [{ ...ada, role: "member" }])
	},
}

export default notOnboarded
