// @effect-diagnostics experimentalApiUsage:off
import { describe, expect, it } from "vitest"
import { routeOfPath } from "./route"
import parity from "./route.parity.json"
import type { OrganizationId, OrganizationMemberId, UserId } from "@hazel/schema"
import type { Theme } from "@hazel/domain/models"
import type { PageName } from "./pages"
import { frameOf, pageOf, TABS, tabOf, titleOf } from "./screens"

/** The pages only a framed host draws (the phone's table says "not on iPhone" for them). */
const FRAME_ONLY: ReadonlyArray<PageName> = [
	"Root",
	"SignIn",
	"Register",
	"Continue",
	"AuthDesktop",
	"ChatIndex",
	"DmsCards",
	"ChannelPage",
	"DesktopSettings",
	"Keybinds",
]

const inputs = {
	session: {
		auth: "SignedIn" as const,
		user: {
			id: "u1" as UserId,
			firstName: "Ada",
			lastName: "Lovelace",
			email: "ada@example.com",
			avatarUrl: null,
			isOnboarded: true,
		},
		organization: { id: "o1" as OrganizationId, name: "Hazel", slug: "hazel", logoUrl: null },
		member: { id: "m1" as OrganizationMemberId, role: "owner" as const },
		orgSlug: "hazel",
	},
	nowMs: 0,
	install: {
		cdnUrl: "https://cdn.example.com",
		linkPreviewUrl: "https://preview.example.com",
		appOrigin: "https://app.example.com",
		apiUrl: "https://api.example.com",
		production: true,
		canSeedDemo: false,
	},
	theme: {
		mode: "system" as const,
		customization: {
			primary: "#6938EF" as Theme.HexColor,
			grayPalette: "gray" as const,
			radius: "normal" as const,
		},
	},
	soundSettings: { enabled: true, volume: 0.5, soundFile: "notification01" as const, cooldownMs: 1000 },
}

/** The registry's answers per route: which tab a route roots, its bar title, which pages are framed. */
describe("the screen registry", () => {
	it("roots each tab at its own route", () => {
		for (const tab of TABS) expect(tabOf(tab.root("hazel"))).toBe(tab.id)
	})

	it("gives a tab only to a tab's root", () => {
		const roots = new Set(TABS.map((tab) => tab.root("hazel")._tag))
		for (const row of parity) {
			const route = routeOfPath(row.path)
			if (tabOf(route) !== null) expect(roots).toContain(route._tag)
		}
	})

	it("gives every route a page on every host, and the phone only pages it draws", () => {
		for (const row of parity) {
			const route = routeOfPath(row.path)
			for (const shell of ["stack", "frame"] as const) {
				for (const isMobile of shell === "stack" ? [true] : [true, false]) {
					const call = pageOf({ ...inputs, route, shell, isMobile })
					expect(call, `${shell} ${row.path}`).not.toBeNull()
					if (shell === "stack") expect(FRAME_ONLY, row.path).not.toContain(call?.page)
				}
			}
		}
	})

	it("titles every framed page, so the phone's bar names it", () => {
		for (const row of parity) {
			const route = routeOfPath(row.path)
			const frame = frameOf(route)
			if (frame !== null) expect(frame, row.path).toBe(titleOf(route))
			if (frame !== null) expect(frame.length, row.path).toBeGreaterThan(0)
		}
	})
})
