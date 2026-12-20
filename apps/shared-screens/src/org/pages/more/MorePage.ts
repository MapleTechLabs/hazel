/**
 * `/:org/more`, a phone's More tab as Slack's: who you are at the top, then the workspace's other
 * sections, every settings page (grouped as the desk's settings sidebar, which a phone has not) and your
 * own settings, each a row that opens its page. Every row is a link but the account's last three (Set
 * status, Feedback, Log out), which ask the app as the desk's account menu does.
 */
import { Command, UiSchema } from "@effect/ui"
import * as Apple from "@hazel/ui/vocabulary/apple"
import { Tessera } from "@hazel/ui/vocabulary/index"
import type { IconName } from "@hazel/ui/vocabulary/options"
import { Schema } from "effect"
import { initialsOf } from "../../../activity/format"
import { OpenModal, SignOut } from "../../../app/requests"
import { Session } from "../../../app/session"

/** Each row's page, as the host's routes name it. */
export { moreHrefsOf } from "./hrefs"

export const MoreHrefs = Schema.Struct({
	profile: Schema.String,
	customers: Schema.String,
	members: Schema.String,
	invite: Schema.String,
	workspaceSettings: Schema.String,
	team: Schema.String,
	groups: Schema.String,
	customEmojis: Schema.String,
	integrations: Schema.String,
	installedApps: Schema.String,
	marketplace: Schema.String,
	yourApps: Schema.String,
	chatSync: Schema.String,
	connectInvites: Schema.String,
	notifications: Schema.String,
	appearance: Schema.String,
	linkedAccounts: Schema.String,
	agents: Schema.String,
	switchWorkspace: Schema.String,
})
export type MoreHrefs = typeof MoreHrefs.Type

export const MoreProps = Schema.Struct({ session: Session, hrefs: MoreHrefs })
export type MoreProps = typeof MoreProps.Type

// The account menu's actions (a desk's account card, which a phone's Home does not draw).
const MoreMessage = UiSchema.TaggedEnum({
	PressedSetStatus: {},
	PressedFeedback: {},
	PressedSignOut: {},
	CompletedRequest: {},
})

const MoreDef = Tessera.component({
	name: "MorePage",
	props: MoreProps,
	model: Schema.Struct({}),
	message: MoreMessage,
})

type H = Parameters<Parameters<typeof MoreDef.make>[0]["view"]>[0]

interface Row {
	readonly title: string
	readonly href: string
	readonly icon: IconName
}

const row = (h: H, entry: Row) =>
	h.item
		.key(entry.href)
		.title(entry.title)
		.href(entry.href)
		// HAZEL-GAP(p4-item-list-row): today's phone list row is `min-h-12 px-4 py-2.5`, a 20pt glyph in a
		// 32pt box, a medium 14pt title and a 16pt muted chevron; `row` is the sidebar's.
		.leading(h.icon.name(entry.icon))
		.trailing(h.icon.name("chevron-right"))

const section = (h: H, title: string, rows: ReadonlyArray<Row>) =>
	h.section
		.key(title)
		.appearance("list")
		.title(title)
		.children(...rows.map((entry) => row(h, entry)))

export const MorePage = MoreDef.make({
	init: () => ({}),
	update: {
		PressedSetStatus: ($) =>
			$.run(
				OpenModal.make({ modal: { _tag: "SetStatus" } }).pipe(
					Command.map(() => MoreMessage.CompletedRequest()),
				),
			),
		PressedFeedback: ($) =>
			$.run(
				OpenModal.make({ modal: { _tag: "Feedback" } }).pipe(
					Command.map(() => MoreMessage.CompletedRequest()),
				),
			),
		PressedSignOut: ($) =>
			$.run(SignOut.make({}).pipe(Command.map(() => MoreMessage.CompletedRequest()))),
		CompletedRequest: ($) => $.model,
	},
	view: (h) => {
		const { user, organization } = h.props.session
		const { hrefs } = h.props
		const screen = h.screen
			.annotate(Tessera.Presentation, "adaptive")
			.annotate(Apple.NavigationTitle, "large")
			.annotate(Apple.ToolbarBackground, "automatic")
		if (user === null) return screen.key("more").surface("page").title("More")
		const name = `${user.firstName} ${user.lastName}`.trim() || user.email
		return screen
			.key("more")
			.surface("page")
			.title("More")
			.children(
				h.section
					.key("profile")
					.appearance("list")
					.children(
						h.item
							.key("profile")
							.title(name)
							.subtitle(user.email)
							.href(hrefs.profile)
							.leadingSize("large")
							.leading(
								h.avatar
									.name(name)
									.initials(initialsOf(name))
									.src(user.avatarUrl ?? undefined)
									.size("medium"),
							)
							.trailing(h.icon.name("chevron-right")),
					),
				// The phone's way to every page a desk's sidebars list, grouped as the settings sidebar is.
				section(h, organization?.name ?? "Workspace", [
					{ title: "Members", href: hrefs.members, icon: "users" },
					{ title: "Invite people", href: hrefs.invite, icon: "user-plus" },
					{ title: "Customers", href: hrefs.customers, icon: "office" },
				]),
				section(h, "Workspace settings", [
					{ title: "General", href: hrefs.workspaceSettings, icon: "gear" },
					{ title: "Team", href: hrefs.team, icon: "users" },
					{ title: "Groups", href: hrefs.groups, icon: "profiles" },
					{ title: "Custom emojis", href: hrefs.customEmojis, icon: "emoji-add" },
				]),
				section(h, "Apps & integrations", [
					{ title: "Integrations", href: hrefs.integrations, icon: "integration" },
					{ title: "Marketplace", href: hrefs.marketplace, icon: "shop" },
					{ title: "Installed apps", href: hrefs.installedApps, icon: "apps" },
					{ title: "Your apps", href: hrefs.yourApps, icon: "code" },
				]),
				section(h, "Shared channels", [
					{ title: "Chat sync", href: hrefs.chatSync, icon: "refresh" },
					{ title: "Connect invites", href: hrefs.connectInvites, icon: "link" },
				]),
				section(h, "You", [
					{ title: "Notifications", href: hrefs.notifications, icon: "bell" },
					{ title: "Appearance", href: hrefs.appearance, icon: "paintbrush" },
					{ title: "Linked accounts", href: hrefs.linkedAccounts, icon: "link" },
					{ title: "Agents", href: hrefs.agents, icon: "sparkles" },
					{ title: "Switch workspace", href: hrefs.switchWorkspace, icon: "refresh" },
				]),
				// The account card's menu on a desk; a phone keeps them here.
				h.section
					.key("account")
					.appearance("list")
					.title("Account")
					.children(
						h.item
							.key("status")
							.title("Set status")
							.leading(h.icon.name("emoji"))
							.on("press", MoreMessage.PressedSetStatus()),
						h.item
							.key("feedback")
							.title("Feedback")
							.leading(h.icon.name("support"))
							.on("press", MoreMessage.PressedFeedback()),
						h.item
							.key("logout")
							.title("Log out")
							.leading(h.icon.name("logout"))
							.on("press", MoreMessage.PressedSignOut()),
					),
			)
	},
})
