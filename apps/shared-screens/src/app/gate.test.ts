/** The one sign-in and onboarding gate both hosts stand on (`./gate`). */
import { OrganizationId, OrganizationMemberId, UserId } from "@hazel/schema"
import { describe, expect, it } from "vitest"
import { SIGNED_OUT } from "./current-session"
import { gateHrefOf, gateOf } from "./gate"
import type { Session } from "./session"

const user = (isOnboarded: boolean) => ({
	id: UserId.make("891c4881-7560-578d-965a-fb38c858ca67"),
	firstName: "Ada",
	lastName: "Lovelace",
	email: "ada@example.com",
	avatarUrl: null,
	isOnboarded,
})

const signedIn = (isOnboarded: boolean, slug: string | null): Session => ({
	auth: "SignedIn",
	user: user(isOnboarded),
	organization:
		slug === null
			? null
			: {
					id: OrganizationId.make("00000002-0000-4000-8000-000000000001"),
					name: "Hazel",
					slug,
					logoUrl: null,
				},
	member:
		slug === null
			? null
			: { id: OrganizationMemberId.make("00000004-0000-4000-8000-000000000001"), role: "owner" },
	orgSlug: slug,
})

describe("gateOf", () => {
	it("waits while the session or its user is not known", () => {
		expect(gateOf({ ...SIGNED_OUT, auth: "Loading" }, null)._tag).toBe("Wait")
		expect(gateOf({ ...signedIn(true, "hazel"), user: null }, null)._tag).toBe("Wait")
	})

	it("signs a signed-out visitor in, coming back where they were", () => {
		const gate = gateOf(SIGNED_OUT, "/hazel/chat")
		expect(gateHrefOf(gate)).toBe("/sign-in?redirect_url=%2Fhazel%2Fchat")
		expect(gateHrefOf(gateOf(SIGNED_OUT, null))).toBe("/sign-in")
	})

	it("onboards a new account with no workspace, as `/` does", () => {
		expect(gateHrefOf(gateOf(signedIn(false, null), null))).toBe("/onboarding")
	})

	it("offers an onboarded account with no workspace its workspaces (where it creates one)", () => {
		expect(gateHrefOf(gateOf(signedIn(true, null), null))).toBe("/select-organization")
	})

	it("lets a session in a workspace through to the host's frame", () => {
		expect(gateOf(signedIn(true, "hazel"), null)._tag).toBe("Workspace")
		// The organization is the session's: an account still onboarding is in it already.
		expect(gateOf(signedIn(false, "hazel"), null)._tag).toBe("Workspace")
	})
})
