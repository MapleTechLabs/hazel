// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/** A channel's voice call in the sidebar: who is listed, how the row reads, and what "Join" asks for. */
import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { ChannelId, ChannelMemberId, OrganizationId, UserId } from "@hazel/schema"
import { describe, expect, test } from "vitest"
import { JoinVoice } from "../app/requests"
import { ChannelSidebar, type ChannelSidebarProps, initModel, type Model } from "./ChannelSidebar"
import { callsOf, type Entry, MAX_CALL_FACES, type Occupant, type Thread } from "./model"

const id = (group: number, n: number) => `0000000${group}-0000-4000-8000-00000000000${n}`
const general = ChannelId.make(id(5, 1))
const design = ChannelId.make(id(5, 2))
const dm = ChannelId.make(id(5, 3))
const thread = ChannelId.make(id(5, 4))
const ada = UserId.make(id(2, 1))

const props: ChannelSidebarProps = {
	organizationId: OrganizationId.make(id(1, 1)),
	userId: ada,
	orgSlug: "hazel",
	activeChannelId: null,
	membersActive: false,
	hintDismissed: true,
	paletteKey: null,
	chrome: false,
}

const entry = (channelId: ChannelId, name: string, type = "public"): Entry => ({
	id: channelId,
	name,
	type,
	icon: null,
	sectionId: null,
	memberId: ChannelMemberId.make(id(7, 1)),
	isMuted: false,
	mutedUntilMs: null,
	notificationLevel: null,
	isFavorite: false,
	notificationCount: 0,
})

/** Person `n` in `channelId`'s call; they joined in the order of their numbers. */
const occupant = (n: number, firstName: string, overrides: Partial<Occupant> = {}): Occupant => ({
	channelId: general,
	userId: UserId.make(id(2, n)),
	firstName,
	lastName: "Hopper",
	avatarUrl: null,
	provider: "livekit",
	joinedAtMs: n,
	...overrides,
})
const self = occupant(1, "Ada")
const grace = occupant(2, "Grace")
const alan = occupant(3, "Alan")
const margaret = occupant(4, "Margaret")
const dennis = occupant(5, "Dennis")

describe("callsOf", () => {
	test("lists a channel's call once, the user first, then in the order people joined", () => {
		const [call, ...rest] = callsOf([margaret, grace, self], ada).get(general) ?? []
		expect(rest).toEqual([])
		expect(call).toMatchObject({
			provider: "livekit",
			title: "You, Grace, Margaret",
			description: "In the voice call: Ada Hopper, Grace Hopper, Margaret Hopper",
			includesSelf: true,
		})
		expect(call?.occupants.map((person) => person.userId)).toEqual([
			self.userId,
			grace.userId,
			margaret.userId,
		])
	})

	test("a call the user is not in names nobody You", () => {
		expect(callsOf([grace], ada).get(general)).toMatchObject([{ title: "Grace", includesSelf: false }])
	})

	test("people on different providers do not hear each other: a row each, named for its provider", () => {
		const calls = callsOf([grace, alan, occupant(4, "Margaret", { provider: "realtimekit" })], ada)
		expect(calls.get(general)).toMatchObject([
			{
				provider: "livekit",
				title: "LiveKit · Grace, Alan",
				description: "In the voice call on LiveKit: Grace Hopper, Alan Hopper",
			},
			{ provider: "realtimekit", title: "RealtimeKit · Margaret" },
		])
	})

	test("keeps each channel's call apart, and has nothing for a channel without one", () => {
		const calls = callsOf([grace, occupant(3, "Alan", { channelId: design })], ada)
		expect(calls.get(general)).toMatchObject([{ title: "Grace" }])
		expect(calls.get(design)).toMatchObject([{ title: "Alan" }])
		expect(calls.get(dm)).toBeUndefined()
	})

	test("someone without a first name still has a name", () => {
		const calls = callsOf(
			[occupant(2, "", { lastName: "Hopper" }), occupant(3, "", { lastName: "" })],
			ada,
		)
		expect(calls.get(general)).toMatchObject([{ title: "Hopper, Someone" }])
	})
})

const scene = (model: Partial<Model>, as: ChannelSidebarProps = props) =>
	Scene.start(ChannelSidebar, as).given({ ...initModel(as), loaded: true, ...model })

const item = (title: string): Locator.Locator => ({
	description: `<hz:item title=${title}>`,
	all: (root) =>
		Locator.all(root, Locator.tag("hz:item")).filter((node) => node.props?.["title"] === title),
})
const inside = (parent: Locator.Locator, tag: string) => Locator.inside(parent, Locator.tag(tag))
const joinButton = (row: Locator.Locator): Locator.Locator => ({
	description: `${row.description} Join call`,
	all: (root) =>
		Locator.all(root, inside(row, "hz:button")).filter((node) => node.props?.["label"] === "Join call"),
})
const titlesOf = (s: ReturnType<typeof scene>) =>
	s.all(Locator.tag("hz:item")).map((node) => node.props?.["title"])

describe("a call in the sidebar", () => {
	test("a channel nobody is calling in draws nothing extra", () => {
		const s = scene({ entries: [entry(general, "general")] })
		expect(titlesOf(s)).toEqual(["Browse channels", "Members", "general"])
		s.expect(Locator.tag("hz:avatarStack")).toBeAbsent()
	})

	test("one person: a row under the channel with a live mark, their name and face, and Join", () => {
		const s = scene({ entries: [entry(general, "general")], voice: [grace] })
		expect(titlesOf(s)).toEqual(["Browse channels", "Members", "general", "Grace"])
		const row = item("Grace")
		// Under its channel like a thread, and it opens the channel like the row above it.
		expect(s.get(row).props).toMatchObject({ nested: "last", href: `/hazel/chat/${general}` })
		expect(s.get(inside(row, "hz:icon")).props).toMatchObject({ name: "volume", tint: "green" })
		expect(s.all(inside(row, "hz:avatar")).map((node) => node.props)).toMatchObject([
			{ name: "Grace Hopper", initials: "GH", size: "xxsmall" },
		])
		expect(s.get(inside(row, "hz:avatarStack")).props?.["overflow"] ?? 0).toBe(0)
		// Everyone's full name, on hover and for a screen reader.
		expect(s.get(Locator.tag("hz:tooltip")).props?.["label"]).toBe("In the voice call: Grace Hopper")

		s.fire(row, "press")
		expect(s.get(item("general")).props?.["selected"]).toBe(true)
	})

	test("more people than faces: the first few, and a count of the rest", () => {
		const s = scene({
			entries: [entry(general, "general")],
			voice: [grace, alan, margaret, dennis, self],
		})
		const row = item("You, Grace, Alan, Margaret, Dennis")
		expect(s.all(inside(row, "hz:avatar")).map((node) => node.props?.["name"])).toEqual(
			["Ada Hopper", "Grace Hopper", "Alan Hopper"].slice(0, MAX_CALL_FACES),
		)
		expect(s.get(inside(row, "hz:avatarStack")).props?.["overflow"]).toBe(2)
	})

	test("Join enters the call on the provider its people are on", () => {
		const s = scene({
			entries: [entry(general, "general")],
			voice: [occupant(2, "Grace", { provider: "realtimekit" })],
		})
		s.fire(joinButton(item("Grace")), "press").expectExact(
			JoinVoice.make({ channelId: general, provider: "realtimekit", name: "general" }),
		)
		s.resolve(JoinVoice, Component.noop)
		// Joining is not opening the channel.
		expect(s.get(item("general")).props?.["selected"] ?? false).toBe(false)
	})

	test("a call this page is in has nothing to join", () => {
		const s = scene({
			entries: [entry(general, "general")],
			voice: [self, grace],
			ownCall: { channelId: general, provider: "livekit" },
		})
		s.expect(joinButton(item("You, Grace"))).toBeAbsent()
	})

	test("listed in a call this page is not in (a reload left it): it can be joined again", () => {
		const s = scene({ entries: [entry(general, "general")], voice: [self, grace], ownCall: null })
		s.fire(joinButton(item("You, Grace")), "press").expectExact(
			JoinVoice.make({ channelId: general, provider: "livekit", name: "general" }),
		)
	})

	test("a phone shows the call and opens the channel: its hosts do not call yet", () => {
		const s = scene({ entries: [entry(general, "general")], voice: [grace] }, { ...props, chrome: true })
		s.expect(item("Grace")).toExist()
		s.expect(joinButton(item("Grace"))).toBeAbsent()
	})

	test("two providers in one channel: a row each, each joining its own", () => {
		const s = scene({
			entries: [entry(general, "general")],
			voice: [grace, occupant(3, "Alan", { provider: "realtimekit" })],
		})
		expect(titlesOf(s).slice(2)).toEqual(["general", "LiveKit · Grace", "RealtimeKit · Alan"])
		expect(s.get(item("LiveKit · Grace")).props?.["nested"]).toBe("middle")
		expect(s.get(item("RealtimeKit · Alan")).props?.["nested"]).toBe("last")
		s.fire(joinButton(item("RealtimeKit · Alan")), "press").expectExact(
			JoinVoice.make({ channelId: general, provider: "realtimekit", name: "general" }),
		)
	})

	test("the call sits above the channel's threads, and a thread's own call is a mark on its row", () => {
		const threads: ReadonlyArray<Thread> = [
			{
				id: thread,
				name: "launch plan",
				parentChannelId: general,
				createdAtMs: 0,
				notificationCount: 1,
			},
		]
		const s = scene({
			entries: [entry(general, "general")],
			threads,
			voice: [grace, occupant(3, "Alan", { channelId: thread })],
		})
		expect(titlesOf(s).slice(2)).toEqual(["general", "Grace", "launch plan"])
		// The call row is no longer the last of the channel's nested rows.
		expect(s.get(item("Grace")).props?.["nested"]).toBe("middle")
		expect(s.get(inside(item("launch plan"), "hz:icon")).props).toMatchObject({
			name: "volume",
			tint: "green",
		})
		s.expect(inside(item("launch plan"), "hz:avatarStack")).toBeAbsent()
	})

	test("a DM's call is under its row, named for the person when joined", () => {
		const s = scene({
			entries: [entry(dm, "", "single")],
			dmPeople: {
				[dm]: [{ userId: grace.userId, firstName: "Grace", lastName: "Hopper", avatarUrl: null }],
			},
			voice: [occupant(2, "Grace", { channelId: dm })],
		})
		expect(titlesOf(s).slice(2)).toEqual(["Grace Hopper", "Grace"])
		s.fire(joinButton(item("Grace")), "press").expectExact(
			JoinVoice.make({ channelId: dm, provider: "livekit", name: "Grace Hopper" }),
		)
	})

	test("a folded section hides its channels' calls with them", () => {
		const s = scene({ entries: [entry(general, "general")], voice: [grace], collapsed: ["default"] })
		s.expect(item("Grace")).toBeAbsent()
	})
})
