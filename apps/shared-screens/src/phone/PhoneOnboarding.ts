// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The phone before its account has a workspace (so before `PhoneShell`). A new account gets the
 * shared onboarding, with the app's theme as it changes (the theme step applies each pick) and the
 * clock; the host ignores its in-app navigation, so the flow keeps its step in its Model, and
 * finishing it reloads the app (`Reload`). An onboarded account with no workspace (onboarding's
 * creator flow makes none) gets the web's `/select-organization` answer: the create-workspace form,
 * once the sync has said there is none, whose `Reload` then finds the new one. The script mounts
 * the shell as soon as a workspace syncs.
 */
import { Subscription, UiSchema } from "@effect/ui"
import type { UserId } from "@hazel/schema"
import { Hazel } from "@hazel/ui/vocabulary/index"
import { eq } from "@tanstack/db"
import { Duration, Schema, Stream } from "effect"
import { withData } from "../app/live"
import { ThemePreference } from "../app/requests"
import { Session } from "../app/session"
import { OnboardingPage } from "../onboarding/pages/onboarding/OnboardingPage"
import { CreateWorkspace } from "../org/components/CreateWorkspace"
import { PhonePreferences } from "./preferences"

export const PhoneOnboardingProps = Schema.Struct({
	session: Session,
	/** The host the create-workspace form shows a workspace's URL under (`app/screens` `shareHostOf`). */
	shareHost: Schema.String,
})

const PhoneOnboardingModel = Schema.Struct({
	/** Null until the app's theme first arrives (`PhonePreferences`). */
	theme: Schema.NullOr(ThemePreference),
	nowMs: Schema.Finite,
	/** The sync has said the user is in no workspace (only asked once they are onboarded). */
	hasNoWorkspace: Schema.Boolean,
})

export const PhoneOnboardingMessage = UiSchema.TaggedEnum({
	ReceivedTheme: { theme: ThemePreference },
	Ticked: { nowMs: Schema.Finite },
	UpdatedWorkspaces: { hasNoWorkspace: Schema.Boolean },
})

/** How often the time zone step's clocks move on. */
const TICK = Duration.seconds(30)

/**
 * Whether the user is in no workspace, once the org sources have answered: before that, an empty
 * result only means their workspaces have not synced yet.
 */
const noWorkspaceStream = (userId: UserId) =>
	withData((data) =>
		data.liveQueryStream<
			{ readonly member: { readonly id: string } },
			typeof PhoneOnboardingMessage.Type
		>(
			(q) =>
				q
					.from({ member: data.collections.organizationMemberCollection })
					.where(({ member }) => eq(member.userId, userId))
					.findOne(),
			(rows) => PhoneOnboardingMessage.UpdatedWorkspaces({ hasNoWorkspace: rows.length === 0 }),
			{ holdEmptyUntil: data.orgSourcesSettled },
		),
	)

export const PhoneOnboarding = Hazel.component({
	name: "PhoneOnboarding",
	props: PhoneOnboardingProps,
	model: PhoneOnboardingModel,
	message: PhoneOnboardingMessage,
}).make({
	init: () => ({ theme: null, nowMs: Date.now(), hasNoWorkspace: false }),
	update: {
		ReceivedTheme: ($, { theme }) => ({ ...$.model, theme }),
		Ticked: ($, { nowMs }) => ({ ...$.model, nowMs }),
		UpdatedWorkspaces: ($, { hasNoWorkspace }) => ({ ...$.model, hasNoWorkspace }),
	},
	subscriptions: ({ props }) => {
		const user = props.session.user
		return [
			Subscription.make(
				"theme",
				Stream.unwrap(
					PhonePreferences.useSync(({ theme }) =>
						Stream.map(theme, (theme) => PhoneOnboardingMessage.ReceivedTheme({ theme })),
					),
				),
			),
			Subscription.make(
				"clock",
				Stream.tick(TICK).pipe(
					Stream.map(() => PhoneOnboardingMessage.Ticked({ nowMs: Date.now() })),
				),
			),
			user?.isOnboarded === true
				? Subscription.make("workspaces", [user.id], ([userId]) => noWorkspaceStream(userId))
				: null,
		]
	},
	view: (h, model) => {
		const spinner = h.screen.surface("page").children(h.progress.style("spinner"))
		// Onboarded: the onboarding flow would only send the user to `/`, which the phone has no
		// workspace for; creating one is the way on (`SelectOrganizationPage`'s empty state).
		if (h.props.session.user?.isOnboarded === true)
			return model.hasNoWorkspace
				? h.screen
						.key("create-workspace")
						.surface("centered")
						.title("Create your workspace")
						.subtitle("Create a workspace for your team, or ask a teammate to invite you.")
						.children(
							CreateWorkspace(h, { key: "create", props: { shareHost: h.props.shareHost } }),
						)
				: spinner
		return model.theme === null
			? spinner
			: OnboardingPage(h, {
					key: "onboarding",
					props: {
						session: h.props.session,
						urlStep: null,
						orgId: null,
						theme: model.theme,
						nowMs: model.nowMs,
						shareHost: h.props.shareHost,
					},
				})
	},
})
