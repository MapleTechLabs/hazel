// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { ChannelId, ExternalChannelId, SyncChannelLinkId, SyncConnectionId } from "@hazel/schema"
import { describe, expect, test } from "vitest"
import { Navigate, ShowToast } from "../../../../app/requests"
import { byProp, orgId, session } from "../../../../channel-settings/test-support"
import type { ChannelLink, Connection } from "../../../chat-sync/model"
import {
	ChatSyncConnectionMessage as M,
	ChatSyncConnectionPageNoDeps,
	CreateHazelChannel,
	CreateLink,
	Disconnect,
	LinkChange,
	ListExternals,
	ListLinks,
	LoadConnection,
	Externals,
	Links,
	Lookup,
	RemoveLink,
	restoreChatSyncConnection,
	UpdateLink,
} from "./ChatSyncConnectionPage"

/** A chat sync connection's page (`/:org/settings/chat-sync/:connectionId`): its links and the link dialog. */

const connectionId = SyncConnectionId.make("0000000d-0000-4000-8000-000000000001")
const general = ChannelId.make("00000005-0000-4000-8000-000000000001")
const random = ChannelId.make("00000005-0000-4000-8000-000000000002")
const userId = session().user?.id

const linear: Connection = {
	id: connectionId,
	provider: "slack",
	displayName: "Linear",
	status: "active",
	externalWorkspaceId: "W1",
	errorMessage: null,
	lastSyncedAtMs: null,
}
const link: ChannelLink = {
	id: SyncChannelLinkId.make("0000000e-0000-4000-8000-000000000001"),
	hazelChannelId: general,
	externalName: "eng",
	direction: "both",
	isActive: true,
	webhookPermission: "unknown",
}
const external = { id: ExternalChannelId.make("C1"), name: "design", isPrivate: false }

const button = (label: string) => byProp("button", "label", label)
/** A dialog's own button, by its key (closed dialogs keep theirs in the tree). */
const dialogButton = (dialogKey: string, key: string): Locator.Locator => ({
	description: `<hz:dialog key=${dialogKey}> <hz:button key=${key}>`,
	all: (root) =>
		byProp("dialog", "key", dialogKey)
			.all(root)
			.flatMap((node) => Locator.all(node, Locator.tag("hz:button")))
			.filter((node) => node.props?.["key"] === key),
})
/** The connection card's own button (the dialog's confirm has the same label). */
const cardButton = (label: string): Locator.Locator => ({
	description: `<hz:button label=${label} size=small>`,
	all: (root) =>
		button(label)
			.all(root)
			.filter((node) => node.props?.["size"] === "small"),
})
/** The links card header's Link channel (the empty state and the dialog have one too). */
const headerLinkButton: Locator.Locator = {
	description: "<hz:button label=Link channel variant=secondary>",
	all: (root) =>
		button("Link channel")
			.all(root)
			.filter((node) => node.props?.["variant"] === "secondary"),
}
const dialogOpen = (
	s: { get: (locator: Locator.Locator) => { props?: Record<string, unknown> } },
	key: string,
) => s.get(byProp("dialog", "key", key)).props?.["open"] === true
const toast = (intent: "success" | "error", title: string, description: string | null = null) =>
	ShowToast.make({ toast: { intent, title, description } })

const props = { connectionId, session: session() }

const loaded = (links: ReadonlyArray<ChannelLink> = [link]) => {
	const s = Scene.start(ChatSyncConnectionPageNoDeps, props)
		.expectExact(
			LoadConnection.make({ organizationId: orgId, connectionId }),
			ListLinks.make({ organizationId: orgId, syncConnectionId: connectionId, version: 1 }),
		)
		.resolve(LoadConnection, M.SucceededConnection({ organizationId: orgId, connection: linear }))
		.resolve(ListLinks, M.SucceededLinks({ version: 1, links }))
		.resolve(ListExternals, M.SucceededExternals({ workspaceId: "W1", channels: [external] }))

	const withNames =
		links.length === 0
			? s
			: s.subscription(
					`channelNames:"${general}"`,
					M.UpdatedChannelNames({ names: { [general]: "general" } }),
				)
	return withNames.subscription(
		`hazelChannels:"${orgId}"`,
		M.UpdatedHazelChannels({
			channels: [
				{ id: general, name: "general" },
				{ id: random, name: "random" },
			],
		}),
	)
}

describe("chat sync connection page", () => {
	test("shows the connection and its links", () => {
		const s = loaded()
		const text = Locator.textOf(s.root)
		expect(text).toContain("Workspace ID: W1")
		expect(text).toContain("Connected to Slack")
		expect(s.get(byProp("item", "title", "# general")).props?.["subtitle"]).toBe("Both · Slack: #eng")
	})

	test("a connection not in the list is not found; a failed list offers Try again", () => {
		Scene.start(ChatSyncConnectionPageNoDeps, props)
			.resolve(LoadConnection, M.SucceededConnection({ organizationId: orgId, connection: null }))
			.resolve(ListLinks, M.SucceededLinks({ version: 1, links: [] }))
			.expect(byProp("emptyState", "title", "Connection not found"))
			.toExist()
		Scene.start(ChatSyncConnectionPageNoDeps, props)
			.resolve(LoadConnection, M.FailedConnection({ organizationId: orgId, reason: "Offline" }))
			.resolve(ListLinks, M.SucceededLinks({ version: 1, links: [] }))
			.fire(button("Try again"), "press")
			.expectExact(LoadConnection.make({ organizationId: orgId, connectionId }))
	})

	test("pauses a link from its menu, then reloads the links", () => {
		loaded()
			.fire(byProp("menu", "label", "Channel link actions"), "select", { id: "toggle" })
			.expectExact(
				UpdateLink.make({
					organizationId: orgId,
					syncChannelLinkId: link.id,
					provider: "slack",
					change: LinkChange.Active({ isActive: false }),
				}),
			)
			.resolve(UpdateLink, M.SucceededUpdateLink({ linkId: link.id, title: "Channel link paused" }))
			.expectExact(
				toast("success", "Channel link paused"),
				ListLinks.make({ organizationId: orgId, syncConnectionId: connectionId, version: 2 }),
			)
	})

	test("removes a link after confirming", () => {
		const s = loaded().fire(byProp("menu", "label", "Channel link actions"), "select", { id: "remove" })
		expect(dialogOpen(s, "remove-link")).toBe(true)
		s.fire(dialogButton("remove-link", "confirm"), "press")
			.expectExact(RemoveLink.make({ organizationId: orgId, syncChannelLinkId: link.id }))
			.resolve(RemoveLink, M.SucceededRemoveLink())
			.expectExact(
				toast("success", "Channel link removed"),
				ListLinks.make({ organizationId: orgId, syncConnectionId: connectionId, version: 2 }),
			)
		expect(dialogOpen(s, "remove-link")).toBe(false)
	})

	test("links an existing channel, importing history", () => {
		const s = loaded([]).fire(headerLinkButton, "press")
		expect(dialogOpen(s, "link-channel")).toBe(true)
		s.fire(byProp("select", "label", "Slack Channel"), "change", { value: "C1" })
			.fire(byProp("select", "label", "Existing channel"), "change", { value: random })
			.fire(byProp("choiceGroup", "label", "Message history"), "change", { selected: ["100"] })
			.fire(dialogButton("link-channel", "submit"), "press")
			.expectExact(
				CreateLink.make({
					organizationId: orgId,
					syncConnectionId: connectionId,
					hazelChannel: { id: random, name: "random" },
					externalChannel: external,
					direction: "both",
					historyLimit: 100,
				}),
			)
			.resolve(
				CreateLink,
				M.SucceededCreateLink({
					channel: { id: random, name: "random" },
					title: "Linked #random to #design",
				}),
			)
		expect(dialogOpen(s, "link-channel")).toBe(false)
	})

	test("a new channel is named after the picked one, created, then linked", () => {
		const s = loaded([])
			.fire(headerLinkButton, "press")
			.fire(byProp("select", "label", "Slack Channel"), "change", { value: "C1" })
			.fire(byProp("choiceGroup", "label", "Hazel channel"), "change", { selected: ["new"] })
		expect(s.get(byProp("textField", "label", "New channel name")).props?.["description"]).toBe(
			"Creates a public channel, #design, and links it.",
		)
		if (userId === undefined) throw new Error("the session has a user")
		s.fire(dialogButton("link-channel", "submit"), "press")
			.expectExact(
				CreateHazelChannel.make({ organizationId: orgId, currentUserId: userId, name: "design" }),
			)
			.resolve(
				CreateHazelChannel,
				M.SucceededCreateChannel({ channel: { id: random, name: "design" } }),
			)
			.expectExact(
				CreateLink.make({
					organizationId: orgId,
					syncConnectionId: connectionId,
					hazelChannel: { id: random, name: "design" },
					externalChannel: external,
					direction: "both",
					historyLimit: 0,
				}),
			)
	})

	test("disconnects after confirming and goes back to the list", () => {
		const s = loaded().fire(cardButton("Disconnect"), "press")
		expect(dialogOpen(s, "disconnect")).toBe(true)
		s.fire(dialogButton("disconnect", "confirm"), "press")
			.expectExact(Disconnect.make({ organizationId: orgId, syncConnectionId: connectionId }))
			.resolve(Disconnect, M.SucceededDisconnect())
			.expectExact(
				Navigate.make({
					href: "/hazel/settings/chat-sync",
					replace: false,
					toast: { intent: "success", title: "Connection deleted", description: null },
				}),
			)
			.resolve(Navigate, Component.noop)
	})
})

describe("history", () => {
	const saved = {
		connection: Lookup.Loaded({ connection: linear }),
		links: Links.Loading(),
		linksVersion: 5,
		updating: [],
		channelNames: {},
		hazelChannels: [],
		externals: Externals.Loading(),
		form: null,
		removeLink: { _tag: "Closed" as const },
		disconnect: { _tag: "Closed" as const },
		suggestion: null,
	}

	test("Back lists the links again at init's version, so its answer lands", () => {
		expect(restoreChatSyncConnection(saved).linksVersion).toBe(1)
	})

	test("a channel list still loading at Back loads again once the connection answers", () => {
		expect(restoreChatSyncConnection(saved).connection).toEqual(Lookup.Loading())
		const loadedChannels = { ...saved, externals: Externals.Loaded({ channels: [] }) }
		expect(restoreChatSyncConnection(loadedChannels).connection).toEqual(saved.connection)
	})
})
