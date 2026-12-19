import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { OrganizationId, UserId } from "@hazel/schema"
import { describe, expect, test } from "vitest"
import { OpenModal, SignOut } from "../../../app/requests"
import { byProp } from "../../../settings/testing"
import type { Session } from "../../../app/session"
import { type MoreHrefs, MorePage, moreHrefsOf } from "./MorePage"

/** A phone's More tab: who you are, the workspace's sections and your own settings, all links. */

const session: Session = {
	auth: "SignedIn",
	user: {
		id: UserId.make("00000002-0000-4000-8000-000000000001"),
		firstName: "Ada",
		lastName: "Lovelace",
		email: "ada@hazel.test",
		avatarUrl: null,
		isOnboarded: true,
	},
	organization: {
		id: OrganizationId.make("00000001-0000-4000-8000-000000000001"),
		name: "Hazel",
		slug: "hazel",
		logoUrl: null,
	},
	member: null,
	orgSlug: "hazel",
}

const hrefs: MoreHrefs = moreHrefsOf("hazel")

const items = (root: Locator.Node) => Locator.all(root, Locator.tag("ts:item"))

describe("more page", () => {
	test("requests a large navigation title on hosts that support it", () => {
		const s = Scene.start(MorePage, { session, hrefs })
		expect(s.get(Locator.tag("ts:screen")).props?.["annotations"]).toEqual({
			"tessera.presentation": "adaptive",
			"apple.navigationTitle": "large",
			"apple.toolbarBackground": "automatic",
		})
	})

	test("the user first, then every page a desk's sidebars list, grouped, each row a link", () => {
		const s = Scene.start(MorePage, { session, hrefs })
		const rows = items(s.root).map((node) => [node.props?.["title"], node.props?.["href"]])
		expect(rows).toEqual([
			["Ada Lovelace", hrefs.profile],
			["Members", hrefs.members],
			["Invite people", hrefs.invite],
			["Customers", hrefs.customers],
			["General", hrefs.workspaceSettings],
			["Team", hrefs.team],
			["Groups", hrefs.groups],
			["Custom emojis", hrefs.customEmojis],
			["Integrations", hrefs.integrations],
			["Marketplace", hrefs.marketplace],
			["Installed apps", hrefs.installedApps],
			["Your apps", hrefs.yourApps],
			["Chat sync", hrefs.chatSync],
			["Connect invites", hrefs.connectInvites],
			["Notifications", hrefs.notifications],
			["Appearance", hrefs.appearance],
			["Linked accounts", hrefs.linkedAccounts],
			["Agents", hrefs.agents],
			["Switch workspace", hrefs.switchWorkspace],
			["Set status", undefined],
			["Feedback", undefined],
			["Log out", undefined],
		])
		const sections = Locator.all(s.root, Locator.tag("ts:section")).map((node) => node.props?.["title"])
		expect(sections).toEqual([
			undefined,
			"Hazel",
			"Workspace settings",
			"Apps & integrations",
			"Shared channels",
			"You",
			"Account",
		])
		expect(hrefs.linkedAccounts).toBe("/hazel/my-settings/linked-accounts")
	})

	test("the account's actions ask the app as the desk's account menu does", () => {
		const item = (title: string) => byProp("item", "title", title)
		Scene.start(MorePage, { session, hrefs })
			.fire(item("Set status"), "press")
			.expectExact(OpenModal.make({ modal: { _tag: "SetStatus" } }))
			.resolve(OpenModal, Component.noop)
			.fire(item("Feedback"), "press")
			.expectExact(OpenModal.make({ modal: { _tag: "Feedback" } }))
			.resolve(OpenModal, Component.noop)
			.fire(item("Log out"), "press")
			.expectExact(SignOut.make({}))
			.resolve(SignOut, Component.noop)
	})

	test("before the user loads, only the title shows", () => {
		const s = Scene.start(MorePage, { session: { ...session, user: null }, hrefs })
		expect(items(s.root)).toHaveLength(0)
	})
})
