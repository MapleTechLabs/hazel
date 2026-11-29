// @effect-diagnostics experimentalApiUsage:off
import { describe, expect, it } from "vitest"
import { routeOfPath } from "./route"
import parity from "./route.parity.json"
import type { OrganizationId, OrganizationMemberId, UserId } from "@hazel/schema"
import type { Theme } from "@hazel/domain/models"
import type { PageName } from "./pages"
import { DEFAULT_SOUND_SETTINGS } from "./requests"
import { frameOf, type PageInputs, pageOf, TABS, tabOf } from "./screens"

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

/** The phone's own lists for a channel (the web shows them as the channel page's tabs). */
const STACK_ONLY: ReadonlyArray<PageName> = ["ChannelScreen", "Files", "Media", "ChannelDetails"]

/** Pages that draw no screen of their own: on the phone the registry frames each in a titled screen. */
const NEEDS_FRAME: ReadonlyArray<PageName> = [
	"Inbox",
	"Home",
	"Profile",
	"Files",
	"ChannelDetails",
	"ChannelOverview",
	"ChannelIntegrations",
	"ChannelConnect",
	"SettingsGeneral",
	"Team",
	"Invitations",
	"Groups",
	"CustomEmojis",
	"Debug",
	"ConnectInvites",
	"ChatSync",
	"ChatSyncConnection",
	"Integrations",
	"InstalledApps",
	"Marketplace",
	"YourApps",
	"Integration",
	"Appearance",
	"NotificationSettings",
	"MyProfile",
	"Agents",
	"LinkedAccounts",
	"CustomersOverview",
	"SupportReport",
	"CustomersList",
	"Plans",
	"Sla",
	"FeatureFlags",
	"Sources",
	"SourceDetail",
	"Unmatched",
]

/** Pages that draw their own screen and bar: a frame around one would stack two bars. */
const OWN_SCREEN: ReadonlyArray<PageName> = [
	"Unavailable",
	"NotFound",
	"Invite",
	"Join",
	"OAuthAuthorize",
	"BotInstall",
	"Onboarding",
	"SetupOrganization",
	"SelectOrganization",
	"More",
	"Media",
	"CustomerDetail",
	"Attention",
	"CustomersInbox",
	"Signals",
	"SignalRule",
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
	soundSettings: DEFAULT_SOUND_SETTINGS,
}

type Base = Omit<PageInputs, "route" | "shell" | "isMobile">

const call = (path: string, shell: PageInputs["shell"], isMobile = shell === "stack", base: Base = inputs) =>
	pageOf({ ...base, route: routeOfPath(path), shell, isMobile })

const propsOf = (path: string, shell: PageInputs["shell"], base: Base = inputs) => {
	const props: object = call(path, shell, shell === "stack", base)?.props ?? {}
	return new Map(Object.entries(props))
}

/** The registry's answers per route: which tab a route roots, which page it draws, which are framed. */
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
			for (const shell of ["stack", "frame"] as const) {
				for (const isMobile of shell === "stack" ? [true] : [true, false]) {
					const drawn = call(row.path, shell, isMobile)
					expect(drawn, `${shell} ${row.path}`).not.toBeNull()
					if (shell === "stack") expect(FRAME_ONLY, row.path).not.toContain(drawn?.page)
				}
			}
		}
	})

	it("never gives the web one of the phone's own pages", () => {
		for (const row of parity) {
			for (const isMobile of [true, false])
				expect(STACK_ONLY, row.path).not.toContain(call(row.path, "frame", isMobile)?.page)
		}
	})

	it("frames, with a title, exactly the phone's pages that have no screen of their own", () => {
		for (const row of parity) {
			const page = call(row.path, "stack")?.page
			const frame = frameOf(routeOfPath(row.path))
			if (frame !== null) expect(frame.length, row.path).toBeGreaterThan(0)
			if (page !== undefined && NEEDS_FRAME.includes(page)) expect(frame, row.path).not.toBeNull()
			if (page !== undefined && OWN_SCREEN.includes(page)) expect(frame, row.path).toBeNull()
		}
	})
})

const CHANNEL = "/hazel/chat/00000003-0000-4000-8000-000000000001"

describe("what a route draws", () => {
	it("keeps one channel page across its tabs on the web; the phone pushes its own screens", () => {
		const paths = [CHANNEL, `${CHANNEL}/files`, `${CHANNEL}/files/media`]
		const web = paths.map((path) => call(path, "frame", false))
		expect(web.map((each) => each?.page)).toEqual(["ChannelPage", "ChannelPage", "ChannelPage"])
		expect(new Set(web.map((each) => each?.key)).size).toBe(1)
		expect(paths.map((path) => call(path, "stack")?.page)).toEqual(["ChannelScreen", "Files", "Media"])
	})

	it("keeps one inbox per workspace across its tabs", () => {
		const paths = ["/hazel/notifications", "/hazel/notifications/unreads", "/hazel/notifications/dms"]
		expect(new Set(paths.map((path) => call(path, "frame")?.key))).toEqual(new Set(["hazel"]))
	})

	it("draws the phone's lists at phone width, and the wide pages on a wide web", () => {
		expect(call("/hazel/chat", "frame", true)?.page).toBe("ChannelList")
		expect(call("/hazel/chat", "frame", false)?.page).toBe("ChatIndex")
		expect(call("/hazel/chat/dms", "frame", true)?.page).toBe("DmsList")
		expect(call("/hazel/chat/dms", "frame", false)?.page).toBe("DmsCards")
	})

	it("waits for the session's workspace before a page that needs it", () => {
		const noWorkspace = { ...inputs, session: { ...inputs.session, organization: null, user: null } }
		expect(call(CHANNEL, "frame", false, noWorkspace)).toBeNull()
		expect(call(CHANNEL, "stack", true, noWorkspace)).toBeNull()
		expect(call("/hazel/settings/chat-sync", "frame", false, noWorkspace)).toBeNull()
	})

	it("sends channel settings to Overview on the web, and lists them on the phone", () => {
		const settings = "/hazel/channels/00000003-0000-4000-8000-000000000001/settings"
		expect(call(settings, "frame")).toMatchObject({
			page: "Redirect",
			props: { href: `${settings}/overview` },
		})
		expect(call(settings, "stack")?.page).toBe("ChannelDetails")
	})

	it("signs in within the web app, and on the install's web app from the phone", () => {
		expect(propsOf("/join/acme", "frame").get("signInHref")).toBe("/sign-in?redirect_url=%2Fjoin%2Facme")
		expect(propsOf("/join/acme", "stack").get("signInHref")).toBe(
			"https://app.example.com/sign-in?redirect_url=%2Fjoin%2Facme",
		)
	})

	it("shows a workspace's URL under the web app's own host on both platforms", () => {
		for (const shell of ["frame", "stack"] as const) {
			expect(propsOf("/select-organization", shell).get("shareHost")).toBe("app.example.com")
			expect(propsOf("/onboarding/setup-organization", shell).get("shareHost")).toBe("app.example.com")
		}
	})

	it("opens a single workspace at once, except from inside one on the phone", () => {
		const noWorkspace = { ...inputs, session: { ...inputs.session, organization: null, orgSlug: null } }
		expect(propsOf("/select-organization", "frame").get("openSingle")).toBe(true)
		expect(propsOf("/select-organization", "stack").get("openSingle")).toBe(false)
		expect(propsOf("/select-organization", "stack", noWorkspace).get("openSingle")).toBe(true)
	})

	it("sends a signed-in phone home from the sign-in pages, and draws them on the web", () => {
		for (const path of ["/", "/sign-in", "/sign-up", "/auth/register", "/auth/continue"]) {
			expect(call(path, "stack"), path).toMatchObject({
				page: "Redirect",
				props: { href: "/hazel/chat" },
			})
			expect(call(path, "frame")?.page, path).not.toBe("Redirect")
		}
	})
})
