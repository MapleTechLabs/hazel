import { Option } from "effect"
import { describe, expect, it } from "vitest"
import type { Session } from "../app/session"
import { ChannelId, type OrganizationId, UserId } from "@hazel/schema"
import { SIGNED_OUT } from "../app/current-session"
import { CallAction, type PhoneCallState } from "./call"
import {
	accountMenuOf,
	closeModal,
	gateRouteOf,
	initialModel,
	openModal,
	open,
	openCall,
	openLink,
	otherOrganizationOf,
	pressCall,
	receiveCall,
	showCall,
	outsideWorkspace,
	pop,
	receiveSession,
	replace,
	showToast,
	statusLine,
} from "./PhoneShell"

const C = "00000003-0000-4000-8000-000000000001"
const me = {
	id: UserId.make("891c4881-7560-578d-965a-fb38c858ca67"),
	firstName: "Ada",
	lastName: "Lovelace",
	email: "ada@example.com",
	avatarUrl: null,
	isOnboarded: true,
}
const empty = initialModel(0)

const sessionOf = (orgSlug: string, name = orgSlug): Session => ({
	auth: "SignedIn",
	user: null,
	organization: { id: `org-${name}` as OrganizationId, name, slug: orgSlug, logoUrl: null },
	member: null,
	orgSlug,
})

describe("PhoneShell navigation", () => {
	it("pushes a route on the current tab, once", () => {
		const once = open(empty, `/hazel/chat/${C}`)
		expect(once.stacks.home).toEqual([`/hazel/chat/${C}`])
		expect(open(once, `/hazel/chat/${C}`)).toBe(once)
		const files = open(once, `/hazel/chat/${C}/files`)
		expect(files.stacks.home).toEqual([`/hazel/chat/${C}`, `/hazel/chat/${C}/files`])
		// Media's "Files" goes back to the Files under it instead of pushing a second one.
		const media = open(files, `/hazel/chat/${C}/files/media`)
		expect(open(media, `/hazel/chat/${C}/files`).stacks.home).toEqual(files.stacks.home)
	})

	it("selects a tab at its root for that tab's own route", () => {
		const deep = open(open({ ...empty, tab: "dms" }, `/hazel/chat/${C}`), "/hazel/notifications")
		expect(deep.tab).toBe("activity")
		expect(deep.stacks.dms).toEqual([`/hazel/chat/${C}`])
		const home = open({ ...deep, stacks: { ...deep.stacks, home: [`/hazel/chat/${C}`] } }, "/hazel/chat")
		expect(home).toMatchObject({ tab: "home", stacks: { home: [] } })
	})

	it("pushes Unreads and All over Activity's Mentions, and Members under Home", () => {
		expect(open(empty, "/hazel/notifications/all").stacks.home).toEqual(["/hazel/notifications/all"])
		expect(open(empty, "/hazel").stacks.home).toEqual(["/hazel"])
	})

	it("opens `/` as the workspace's Home tab at its root (nothing before the session)", () => {
		expect(open(empty, "/")).toBe(empty)
		const deep = open({ ...receiveSession(empty, sessionOf("hazel")), tab: "dms" }, `/hazel/chat/${C}`)
		expect(open(deep, "/")).toMatchObject({
			tab: "home",
			stacks: { home: [], dms: [`/hazel/chat/${C}`] },
		})
	})

	it("pushes the workspace list, invitations and the inbox's former tabs", () => {
		expect(open(empty, "/select-organization").stacks.home).toEqual(["/select-organization"])
		expect(open(empty, "/invite/abc").stacks.home).toEqual(["/invite/abc"])
		expect(open(empty, "/join/acme").stacks.home).toEqual(["/join/acme"])
		expect(open(empty, "/hazel/notifications/threads").stacks.home).toEqual([
			"/hazel/notifications/threads",
		])
	})

	it("ignores a path the table does not know", () => {
		expect(open(empty, "/hazel/unknown")).toBe(empty)
	})

	it("pops the top screens of the current tab only", () => {
		const two = open(open(empty, `/hazel/chat/${C}`), `/hazel/chat/${C}/files`)
		expect(pop(two, 1).stacks.home).toEqual([`/hazel/chat/${C}`])
		expect(pop(two, 5).stacks.home).toEqual([])
	})

	it("replaces the top screen, so back skips it", () => {
		const one = open(empty, `/hazel/chat/${C}`)
		expect(replace(one, `/hazel/chat/${C}/files`).stacks.home).toEqual([`/hazel/chat/${C}/files`])
		expect(replace(empty, `/hazel/chat/${C}`).stacks.home).toEqual([`/hazel/chat/${C}`])
	})

	it("keeps what was opened before the first session, unless it is another workspace's", () => {
		// A link the app was started with (a notification, an invitation after sign-in).
		const started = open(open(empty, `/hazel/chat/${C}`), "/invite/abc")
		expect(receiveSession(started, sessionOf("hazel")).stacks.home).toEqual([
			`/hazel/chat/${C}`,
			"/invite/abc",
		])
		// Signed out there is no workspace: the invitation stays over the sign-in gate.
		expect(receiveSession(started, SIGNED_OUT).stacks.home).toEqual(["/invite/abc"])
		expect(receiveSession(started, sessionOf("acme")).stacks.home).toEqual(["/invite/abc"])
	})

	it("keeps a workspace link opened while signed out for sign-in to come back to", () => {
		const signInBack = (model: ReturnType<typeof receiveSession>) => {
			const gate = gateRouteOf(model.session, model.returnTo)
			return gate !== null && gate._tag === "SignIn" ? Option.getOrNull(gate.redirectUrl) : null
		}
		// The app started with it, before it knew it was signed out.
		const started = receiveSession(open(empty, `/hazel/chat/${C}`), SIGNED_OUT)
		expect(started.stacks.home).toEqual([])
		expect(signInBack(started)).toBe(`/hazel/chat/${C}`)
		// Tapped while the sign-in page shows: no switch is asked, sign-in comes back to it.
		const tapped = openLink(receiveSession(empty, SIGNED_OUT), `/acme/chat/${C}`)
		expect(tapped.switchTo).toBeNull()
		expect(signInBack(tapped.model)).toBe(`/acme/chat/${C}`)
		// Signed in, the same link asks for that workspace.
		const atHazel = receiveSession(empty, sessionOf("hazel"))
		expect(openLink(atHazel, `/acme/chat/${C}`)).toMatchObject({
			switchTo: "acme",
			model: { pendingHref: `/acme/chat/${C}` },
		})
	})

	it("starts the tabs over for another organization, not for the same one", () => {
		const deep = receiveSession(open(empty, `/hazel/chat/${C}`), sessionOf("hazel"))
		expect(deep.stacks.home).toEqual([`/hazel/chat/${C}`])
		const same = receiveSession(open(deep, `/hazel/chat/${C}`), sessionOf("hazel"))
		expect(same.stacks.home).toEqual([`/hazel/chat/${C}`])
		const other = receiveSession({ ...same, tab: "dms" }, sessionOf("acme"))
		expect(other).toMatchObject({ tab: "home", stacks: { home: [], dms: [] } })
	})

	it("keeps the tabs when the organization is renamed (its slug changes, its id does not)", () => {
		const deep = open(receiveSession(empty, sessionOf("hazel")), `/hazel/chat/${C}`)
		const renamed = receiveSession(deep, sessionOf("hazel-hq", "hazel"))
		expect(renamed.stacks.home).toEqual([`/hazel/chat/${C}`])
	})

	it("asks for another organization by a link's slug, then opens the link there", () => {
		const atHazel = receiveSession(empty, sessionOf("hazel"))
		expect(otherOrganizationOf(atHazel, `/hazel/chat/${C}`)).toBeNull()
		expect(otherOrganizationOf(atHazel, `/acme/chat/${C}`)).toBe("acme")
		// The link is pending before the switch runs, so the session that answers it opens it.
		const moved = receiveSession({ ...atHazel, pendingHref: `/acme/chat/${C}` }, sessionOf("acme"))
		expect(moved).toMatchObject({ pendingHref: null, tab: "home", stacks: { home: [`/acme/chat/${C}`] } })
	})

	it("keeps the tabs through a moment without the membership, and the same organization finds them", () => {
		const deep = open(receiveSession(empty, sessionOf("hazel")), `/hazel/chat/${C}`)
		const none: Session = { ...sessionOf("hazel"), organization: null, orgSlug: null }
		const lost = receiveSession(deep, none)
		expect(lost.stacks.home).toEqual([`/hazel/chat/${C}`])
		expect(receiveSession(lost, sessionOf("hazel")).stacks.home).toEqual([`/hazel/chat/${C}`])
		// Another organization after it still starts over.
		expect(receiveSession(lost, sessionOf("acme")).stacks.home).toEqual([])
	})

	it("without a workspace, shows what was opened from its list (creating one, an invitation)", () => {
		const lost = receiveSession(empty, { ...sessionOf("hazel"), organization: null, orgSlug: null })
		const creating = open(lost, "/onboarding/setup-organization")
		expect(creating.stacks.home).toEqual(["/onboarding/setup-organization"])
		expect(
			outsideWorkspace([`/hazel/chat/${C}`, "/onboarding/setup-organization", "/invite/abc"]),
		).toEqual(["/onboarding/setup-organization", "/invite/abc"])
	})

	it("stands on the gate's page while signed out or onboarding, which keeps its own steps", () => {
		const signedOut = receiveSession(empty, SIGNED_OUT)
		expect(gateRouteOf(signedOut.session)?._tag).toBe("SignIn")
		// Sign-in again is the screen on show; signing up is pushed over it.
		expect(open(signedOut, "/sign-in")).toBe(signedOut)
		const signingUp = open(signedOut, "/sign-up")
		expect(signingUp.stacks.home).toEqual(["/sign-up"])
		// Sign-up's "Sign in" goes back to the gate's page under it.
		expect(open(signingUp, "/sign-in?redirect_url=%2F").stacks.home).toEqual([])
		// An invitation's "Sign in": the gate's sign-in comes back to the invitation.
		const invited = open(open(signedOut, "/invite/abc"), "/sign-in?redirect_url=%2Finvite%2Fabc")
		expect(invited.stacks.home).toEqual([])
		const gate = gateRouteOf(invited.session, invited.returnTo)
		expect(gate !== null && gate._tag === "SignIn" ? Option.getOrNull(gate.redirectUrl) : null).toBe(
			"/invite/abc",
		)
		// A plain sign-in keeps it.
		expect(open(invited, "/sign-in").returnTo).toBe("/invite/abc")
		const newAccount: Session = {
			...sessionOf("hazel"),
			user: { ...me, isOnboarded: false },
			organization: null,
			orgSlug: null,
		}
		const onboarding = receiveSession(empty, newAccount)
		expect(gateRouteOf(onboarding.session)?._tag).toBe("Onboarding")
		// The flow's next step replaces its URL: the screen on show keeps it in its Model.
		expect(replace(onboarding, "/onboarding?step=profile")).toBe(onboarding)
		// In a workspace there is no gate.
		expect(gateRouteOf(receiveSession(empty, { ...sessionOf("hazel"), user: me }).session)).toBeNull()
	})

	it("shows toasts, a toast with a shown one's id replacing it", () => {
		const toast = { intent: "loading", title: "Sending", description: null, id: "send" } as const
		const one = showToast(empty, toast)
		const replaced = showToast(one, { ...toast, intent: "success", title: "Sent" })
		expect(replaced.toasts.map((shown) => shown.toast.title)).toEqual(["Sent"])
		expect(showToast(replaced, { intent: "info", title: "Hi", description: null }).toasts).toHaveLength(2)
	})
})

describe("PhoneShell account menu and modals", () => {
	it("opens a fresh modal each time and closes only the one that asked", () => {
		const first = openModal(empty, "SetStatus")
		expect(first.modal).toEqual({ modal: "SetStatus", instance: 1 })
		const second = openModal(first, "Feedback")
		expect(second.modal).toEqual({ modal: "Feedback", instance: 2 })
		expect(closeModal(second, 1)).toBe(second)
		expect(closeModal(second, 2).modal).toBeNull()
	})

	it("shows the status under the name, and offers to clear it only while one is set", () => {
		const none = accountMenuOf({ name: "Ada", email: "ada@hazel.sh", status: null })
		expect(none[0]).toMatchObject({ title: "Ada", subtitle: "ada@hazel.sh" })
		expect(none[0]?.entries.map((entry) => entry.id)).toEqual(["status"])
		const set = accountMenuOf({
			name: "Ada",
			email: "ada@hazel.sh",
			status: { emoji: "🌴", message: "Vacationing", expiresAtMs: null },
		})
		expect(set[0]).toMatchObject({ title: "Ada 🌴", subtitle: "🌴 Vacationing" })
		expect(set[0]?.entries.map((entry) => entry.label)).toEqual(["Edit status", "Clear status"])
		expect(set.flatMap((group) => group.entries.map((entry) => entry.id))).toContain("sign-out")
	})

	it("reads an emoji-only or message-only status as one line", () => {
		expect(statusLine({ emoji: "🤒", message: null, expiresAtMs: null })).toBe("🤒")
		expect(statusLine({ emoji: null, message: "Heads down", expiresAtMs: null })).toBe("Heads down")
		expect(statusLine({ emoji: null, message: null, expiresAtMs: null })).toBeNull()
	})
})

const callIn = (name: string): PhoneCallState => ({
	channelId: ChannelId.make("00000005-0000-4000-8000-000000000001"),
	name,
	phase: "Joining",
	peers: [],
	isMuted: false,
	isDeafened: false,
	outputs: [],
	output: null,
	isMicDenied: false,
})

describe("PhoneShell call", () => {
	it("opens a join's view whether its first state comes before or after", () => {
		expect(receiveCall(showCall(empty), callIn("general")).isCallOpen).toBe(true)
		expect(showCall(receiveCall(empty, callIn("general"))).isCallOpen).toBe(true)
		// The call's stream starts with "no call": that does not close a view a join just opened.
		expect(receiveCall(showCall(empty), null).isCallOpen).toBe(true)
	})

	it("closes the view when the call ends, and on hanging up at once", () => {
		const open = showCall(receiveCall(empty, callIn("general")))
		expect(receiveCall(open, null)).toMatchObject({ call: null, isCallOpen: false })
		expect(pressCall(open, CallAction.Leave()).isCallOpen).toBe(false)
		expect(pressCall(open, CallAction.Mute({ muted: true }))).toBe(open)
	})

	it("keeps the view through a switch to another call", () => {
		const open = showCall(receiveCall(empty, callIn("general")))
		expect(receiveCall(open, callIn("random"))).toMatchObject({
			isCallOpen: true,
			call: { name: "random" },
		})
	})

	it("opens from the bar only with a call", () => {
		expect(openCall(empty)).toBe(empty)
		expect(openCall(receiveCall(empty, callIn("general"))).isCallOpen).toBe(true)
	})
})
