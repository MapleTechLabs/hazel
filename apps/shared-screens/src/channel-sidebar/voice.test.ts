// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/** A channel's voice call in the sidebar: who is listed, how the row reads, and what "Join" asks for. */
import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { ChannelId, ChannelMemberId, OrganizationId, UserId } from "@hazel/schema"
import { describe, expect, test } from "vitest"
import { JoinVoice, ShowVoiceCall } from "../app/requests"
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
	joinedAtMs: n,
	...overrides,
})
const self = occupant(1, "Ada")
const grace = occupant(2, "Grace")
const alan = occupant(3, "Alan")
const margaret = occupant(4, "Margaret")
const dennis = occupant(5, "Dennis")

describe("callsOf", () => {
	test("lists a channel's call, the user first, then in the order people joined", () => {
		const call = callsOf([margaret, grace, self], ada).get(general)
		expect(call).toMatchObject({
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
		expect(callsOf([grace], ada).get(general)).toMatchObject({ title: "Grace", includesSelf: false })
	})

	test("keeps each channel's call apart, and has nothing for a channel without one", () => {
		const calls = callsOf([grace, occupant(3, "Alan", { channelId: design })], ada)
		expect(calls.get(general)).toMatchObject({ title: "Grace" })
		expect(calls.get(design)).toMatchObject({ title: "Alan" })
		expect(calls.get(dm)).toBeUndefined()
	})

	test("someone without a first name still has a name", () => {
		const calls = callsOf(
			[occupant(2, "", { lastName: "Hopper" }), occupant(3, "", { lastName: "" })],
			ada,
		)
		expect(calls.get(general)).toMatchObject({ title: "Hopper, Someone" })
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
		expect(titlesOf(s)).toEqual(["Browse channels", "Members", "general", "Grace · in a call"])
		const row = item("Grace · in a call")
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
		const row = item("You, Grace, Alan, Margaret, Dennis · in a call")
		expect(s.all(inside(row, "hz:avatar")).map((node) => node.props?.["name"])).toEqual(
			["Ada Hopper", "Grace Hopper", "Alan Hopper"].slice(0, MAX_CALL_FACES),
		)
		expect(s.get(inside(row, "hz:avatarStack")).props?.["overflow"]).toBe(2)
	})

	test("Join enters the channel's call", () => {
		const s = scene({ entries: [entry(general, "general")], voice: [grace] })
		s.fire(joinButton(item("Grace · in a call")), "press").expectExact(
			JoinVoice.make({ channelId: general, name: "general" }),
		)
		s.resolve(JoinVoice, Component.noop)
		// Joining is not opening the channel.
		expect(s.get(item("general")).props?.["selected"] ?? false).toBe(false)
	})

	test("a call this page is in has nothing to join", () => {
		const s = scene({
			entries: [entry(general, "general")],
			voice: [self, grace],
			ownCallChannelId: general,
		})
		s.expect(joinButton(item("You, Grace · in a call"))).toBeAbsent()
	})

	test("the row of the call this page is in opens the call in full, and goes nowhere", () => {
		const s = scene({
			entries: [entry(general, "general"), entry(design, "design")],
			voice: [self, grace],
			ownCallChannelId: general,
		})
		const row = item("You, Grace · in a call")
		// Not a link: a press is the call's, wherever the page is.
		expect(s.get(row).props?.["href"]).toBeUndefined()
		s.fire(row, "press").expectExact(ShowVoiceCall.make({ channelId: general }))
		s.resolve(ShowVoiceCall, Component.noop)
		// The page stays where it was: opening the call selects no channel.
		expect(s.get(item("general")).props?.["selected"] ?? false).toBe(false)
		expect(s.get(item("design")).props?.["selected"] ?? false).toBe(false)
	})

	test("another channel's call, while this page is in one, still opens that channel", () => {
		const s = scene({
			entries: [entry(general, "general"), entry(design, "design")],
			voice: [grace, occupant(3, "Alan", { channelId: design })],
			ownCallChannelId: design,
		})
		const row = item("Grace · in a call")
		expect(s.get(row).props?.["href"]).toBe(`/hazel/chat/${general}`)
		s.fire(row, "press")
		expect(s.get(item("general")).props?.["selected"]).toBe(true)
	})

	test("listed in a call this page is not in (a reload left it): it can be joined again", () => {
		const s = scene({
			entries: [entry(general, "general")],
			voice: [self, grace],
			ownCallChannelId: null,
		})
		s.fire(joinButton(item("You, Grace · in a call")), "press").expectExact(
			JoinVoice.make({ channelId: general, name: "general" }),
		)
	})

	test("a phone shows the call and opens the channel: its hosts do not call yet", () => {
		const s = scene({ entries: [entry(general, "general")], voice: [grace] }, { ...props, chrome: true })
		s.expect(item("Grace · in a call")).toExist()
		s.expect(joinButton(item("Grace · in a call"))).toBeAbsent()
	})

	test("a call in another channel than this page's can be joined", () => {
		const s = scene({
			entries: [entry(general, "general"), entry(design, "design")],
			voice: [grace, occupant(3, "Alan", { channelId: design })],
			ownCallChannelId: design,
		})
		s.expect(joinButton(item("Alan · in a call"))).toBeAbsent()
		s.expect(joinButton(item("Grace · in a call"))).toExist()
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
		expect(titlesOf(s).slice(2)).toEqual(["general", "Grace · in a call", "launch plan · in a call"])
		// The call row is no longer the last of the channel's nested rows.
		expect(s.get(item("Grace · in a call")).props?.["nested"]).toBe("middle")
		expect(s.get(inside(item("launch plan · in a call"), "hz:icon")).props).toMatchObject({
			name: "volume",
			tint: "green",
		})
		s.expect(inside(item("launch plan · in a call"), "hz:avatarStack")).toBeAbsent()
	})

	test("a DM's call is under its row, named for the person when joined", () => {
		const s = scene({
			entries: [entry(dm, "", "single")],
			dmPeople: {
				[dm]: [{ userId: grace.userId, firstName: "Grace", lastName: "Hopper", avatarUrl: null }],
			},
			voice: [occupant(2, "Grace", { channelId: dm })],
		})
		expect(titlesOf(s).slice(2)).toEqual(["Grace Hopper", "Grace · in a call"])
		s.fire(joinButton(item("Grace · in a call")), "press").expectExact(
			JoinVoice.make({ channelId: dm, name: "Grace Hopper" }),
		)
	})

	test("a folded section hides its channels' calls with them", () => {
		const s = scene({ entries: [entry(general, "general")], voice: [grace], collapsed: ["default"] })
		s.expect(item("Grace · in a call")).toBeAbsent()
	})
})
