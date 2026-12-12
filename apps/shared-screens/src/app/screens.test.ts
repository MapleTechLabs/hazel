import { describe, expect, it } from "vitest"
import { hrefOf, routeOfPath } from "./route"
import parity from "./route.parity.json"
import { OrganizationId, type OrganizationMemberId, type UserId } from "@hazel/schema"
import type { Theme } from "@hazel/domain/models"
import type { PageName } from "./pages"
import { DEFAULT_SOUND_SETTINGS } from "./requests"
import { frameOf, type Layout, organizationEntryOf, type PageInputs, pageOf, TABS, tabOf } from "./screens"

/** The pages only a framed host draws (the phone's table says "not on iPhone" for them). */
/**
 * The one fork left between the hosts: the browser's channel page, and the native app's channel
 * screen with Files and All media as screens of their own.
 */
const BROWSER_ONLY: ReadonlyArray<PageName> = ["ChannelPage"]
const NATIVE_ONLY: ReadonlyArray<PageName> = ["ChannelScreen", "Files", "Media"]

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
		server: null,
		browser: true,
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

type Base = Omit<PageInputs, "route" | "layout">

const LAYOUTS: ReadonlyArray<Layout> = ["stacked", "split"]

/** The two hosts as the registry sees them: the native app's stacks, the browser's frame. */
type Host = "stack" | "frame"

const stackedOf = (host: Host): Layout => (host === "stack" ? "stacked" : "split")

const call = (path: string, host: Host, layout = stackedOf(host), base: Base = inputs) =>
	pageOf({
		...base,
		install: { ...base.install, browser: host === "frame" },
		route: routeOfPath(path),
		layout,
	})

const propsOf = (path: string, host: Host, base: Base = inputs) => {
	const props: object = call(path, host, stackedOf(host), base)?.props ?? {}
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

	it("gives every route a page on every host and layout, the channel's own to each", () => {
		for (const row of parity) {
			for (const host of ["stack", "frame"] as const) {
				for (const layout of LAYOUTS) {
					const drawn = call(row.path, host, layout)
					expect(drawn, `${host} ${layout} ${row.path}`).not.toBeNull()
					const other = host === "stack" ? BROWSER_ONLY : NATIVE_ONLY
					expect(other, `${host} ${row.path}`).not.toContain(drawn?.page)
				}
			}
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
		const web = paths.map((path) => call(path, "frame", "split"))
		expect(web.map((each) => each?.page)).toEqual(["ChannelPage", "ChannelPage", "ChannelPage"])
		expect(new Set(web.map((each) => each?.key)).size).toBe(1)
		expect(paths.map((path) => call(path, "stack")?.page)).toEqual(["ChannelScreen", "Files", "Media"])
	})

	it("keeps one inbox per workspace across its tabs", () => {
		const paths = ["/hazel/notifications", "/hazel/notifications/unreads", "/hazel/notifications/dms"]
		expect(new Set(paths.map((path) => call(path, "frame")?.key))).toEqual(new Set(["hazel"]))
	})

	it("draws the phone's lists at phone width, and the wide pages on a wide web", () => {
		expect(call("/hazel/chat", "frame", "stacked")?.page).toBe("ChannelList")
		expect(call("/hazel/chat", "frame", "split")?.page).toBe("ChatIndex")
		expect(call("/hazel/chat/dms", "frame", "stacked")?.page).toBe("DmsList")
		expect(call("/hazel/chat/dms", "frame", "split")?.page).toBe("DmsCards")
	})

	it("enters a workspace at its channel list where screens stack, its home beside it", () => {
		const id = OrganizationId.make("00000002-0000-4000-8000-000000000009")
		expect(hrefOf(organizationEntryOf({ id, slug: "acme" }, "stacked"))).toBe("/acme/chat")
		expect(hrefOf(organizationEntryOf({ id, slug: "acme" }, "split"))).toBe("/acme")
		expect(hrefOf(organizationEntryOf({ id, slug: null }, "split"))).toBe(
			`/onboarding/setup-organization?orgId=${id}`,
		)
	})

	it("waits for the session's workspace before a page that needs it", () => {
		const noWorkspace = { ...inputs, session: { ...inputs.session, organization: null, user: null } }
		expect(call(CHANNEL, "frame", "split", noWorkspace)).toBeNull()
		expect(call(CHANNEL, "stack", "stacked", noWorkspace)).toBeNull()
		expect(call("/hazel/settings/chat-sync", "frame", "split", noWorkspace)).toBeNull()
	})

	it("sends channel settings to Overview on the web, and lists them on the phone", () => {
		const settings = "/hazel/channels/00000003-0000-4000-8000-000000000001/settings"
		expect(call(settings, "frame")).toMatchObject({
			page: "Redirect",
			props: { href: `${settings}/overview` },
		})
		expect(call(settings, "stack")?.page).toBe("ChannelDetails")
	})

	it("signs in within the app on every host, then comes back", () => {
		for (const host of ["frame", "stack"] as const) {
			expect(propsOf("/join/acme", host).get("signInHref")).toBe("/sign-in?redirect_url=%2Fjoin%2Facme")
			expect(propsOf("/invite/abc", host).get("signInHref")).toBe(
				"/sign-in?redirect_url=%2Finvite%2Fabc",
			)
		}
	})

	it("shows a workspace's URL under the web app's own host on both platforms", () => {
		for (const shell of ["frame", "stack"] as const) {
			expect(propsOf("/select-organization", shell).get("shareHost")).toBe("app.example.com")
			expect(propsOf("/onboarding/setup-organization", shell).get("shareHost")).toBe("app.example.com")
		}
	})

	it("opens a single workspace at once, except from inside one where screens stack", () => {
		const noWorkspace = { ...inputs, session: { ...inputs.session, organization: null, orgSlug: null } }
		const openSingle = (host: Host, layout: Layout, base: Base = inputs) =>
			(call("/select-organization", host, layout, base)?.props as { openSingle?: boolean }).openSingle
		expect(openSingle("frame", "split")).toBe(true)
		expect(openSingle("stack", "stacked")).toBe(false)
		expect(openSingle("frame", "stacked")).toBe(false)
		expect(openSingle("stack", "stacked", noWorkspace)).toBe(true)
	})

	it("lists a channel's details where screens stack, and opens its Overview tab side by side", () => {
		const settings = `${CHANNEL.replace("/chat/", "/channels/")}/settings`
		for (const host of ["frame", "stack"] as const) {
			expect(call(settings, host, "stacked")?.page).toBe("ChannelDetails")
			expect(call(settings, host, "split")?.page).toBe("Redirect")
		}
	})

	it("sends a signed-in visitor on a sign-in page where it would have, on every host", () => {
		for (const host of ["stack", "frame"] as const) {
			for (const path of ["/sign-in", "/sign-up"])
				expect(call(path, host), path).toMatchObject({
					page: "Redirect",
					props: { href: "/hazel/chat" },
				})
			expect(call("/sign-in?redirect_url=%2Fhazel%2Fsettings", host)).toMatchObject({
				page: "Redirect",
				props: { href: "/hazel/settings" },
			})
			// A flow under way finishes on its own page.
			for (const path of ["/auth/register", "/auth/continue"])
				expect(call(path, host)?.page).not.toBe("Redirect")
		}
	})

	it("draws the signed-out sign-in pages on every host", () => {
		const signedOut = {
			...inputs,
			session: { ...inputs.session, auth: "SignedOut" as const, user: null },
		}
		for (const host of ["stack", "frame"] as const)
			expect(call("/sign-in", host, stackedOf(host), signedOut)?.page).toBe("SignIn")
	})
})
