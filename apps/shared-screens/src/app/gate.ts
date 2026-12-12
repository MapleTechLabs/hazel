/**
 * The sign-in and onboarding gate, one for every host: which routes need no session, where a
 * signed-out visitor goes, where `/` (and a session with no workspace) sends a signed-in user, and the
 * index routes that only forward. The web's root applies it to its URL; the phone's shell to its
 * stacks (`phone/PhoneShell`). Both read the one `Session` (`./session`).
 */
import type { OrganizationId } from "@hazel/schema"
import { Data, Match, Option } from "effect"
import { AppRoute, hrefOf } from "./route"
import { type Layout, organizationEntryOf } from "./screens"
import { isSessionLoading, type Session, type SessionUser } from "./session"

/** Routes drawn without the signed-in gate: signing in, invitations, consent, not found. */
export const isPublicRoute = AppRoute.isAnyOf([
	"SignIn",
	"SignUp",
	"AuthRegister",
	"AuthContinue",
	"AuthDesktop",
	"Join",
	"Invite",
	"BotInstall",
	"OAuthAuthorize",
	"NotFound",
])

/**
 * Index routes that only forward somewhere else, whatever the session. Redirect-only routes with
 * a page (`ChannelSettings`) forward from the page's `init` instead.
 */
export const routeRedirect = (
	route: AppRoute,
	options: { readonly isProd: boolean },
): Option.Option<AppRoute> =>
	Match.value(route).pipe(
		// The debug settings page is dev-only.
		Match.tag("SettingsDebug", ({ orgSlug }) =>
			options.isProd ? Option.some(AppRoute.SettingsGeneral({ orgSlug })) : Option.none<AppRoute>(),
		),
		// The inbox's former per-source tabs: their rows are all under All now.
		Match.tags({
			NotificationsGeneral: ({ orgSlug }) => Option.some(AppRoute.NotificationsAll({ orgSlug })),
			NotificationsThreads: ({ orgSlug }) => Option.some(AppRoute.NotificationsAll({ orgSlug })),
			NotificationsDms: ({ orgSlug }) => Option.some(AppRoute.NotificationsAll({ orgSlug })),
		}),
		Match.orElse(() => Option.none<AppRoute>()),
	)

/** `/sign-in`, coming back to `returnTo` once signed in. */
export const signInRouteOf = (returnTo: string | null): AppRoute =>
	AppRoute.SignIn({ redirectUrl: Option.fromNullishOr(returnTo), error: Option.none() })

/** A signed-out visitor on a route that needs a session goes to sign-in, then back to `currentUrl`. */
export const authRedirect = (
	route: AppRoute,
	auth: Session["auth"],
	currentUrl: string,
): Option.Option<AppRoute> =>
	auth === "SignedOut" && !isPublicRoute(route) ? Option.some(signInRouteOf(currentUrl)) : Option.none()

export interface RootMembership {
	readonly organizationId: OrganizationId
	readonly slug: string | null
}

/**
 * Where `/` sends a signed-in user once their membership is known: onboarding until they are
 * onboarded, then their workspace, or their workspaces (where they can create one) with none.
 */
export const rootRedirect = (
	user: Pick<SessionUser, "isOnboarded">,
	membership: Option.Option<RootMembership>,
	layout: Layout = "split",
): AppRoute => {
	if (!user.isOnboarded)
		return AppRoute.Onboarding({
			orgId: Option.map(membership, ({ organizationId }) => organizationId),
			step: Option.none(),
		})
	return Option.match(membership, {
		onNone: () => AppRoute.SelectOrganization(),
		onSome: ({ organizationId, slug }) => organizationEntryOf({ id: organizationId, slug }, layout),
	})
}

/**
 * What a host shows for a session that has no workspace to stand in (`Session.organization` is
 * null), whatever it was asked for.
 */
export type Gate = Data.TaggedEnum<{
	/** Who the user is, or whether they are signed in, is not known yet. */
	Wait: {}
	/** Signed out: the sign-in page (`route`), which comes back afterwards. */
	SignIn: { readonly route: AppRoute }
	/** Signed in with no workspace here: onboarding, or the user's workspaces (`route`). */
	NoWorkspace: { readonly route: AppRoute }
	/** Signed in to a workspace: the host's own frame. */
	Workspace: {}
}>
export const Gate = Data.taggedEnum<Gate>()

/**
 * The gate for `session`. `returnTo` is where sign-in comes back to (`null`: the app's home). A
 * session with no organization lands where `/` would send it (`rootRedirect`), so a new account
 * onboards and an onboarded one with no workspace creates one, on every host alike.
 */
export const gateOf = (session: Session, returnTo: string | null): Gate => {
	if (session.auth === "SignedOut") return Gate.SignIn({ route: signInRouteOf(returnTo) })
	if (isSessionLoading(session) || session.user === null) return Gate.Wait()
	if (session.organization === null || session.orgSlug === null)
		return Gate.NoWorkspace({ route: rootRedirect(session.user, Option.none(), "stacked") })
	return Gate.Workspace()
}

/** The href of the route a gate stands on, for a host that keys its screens by href. */
export const gateHrefOf = (gate: Gate): string | null =>
	Gate.$match(gate, {
		Wait: () => null,
		SignIn: ({ route }) => hrefOf(route),
		NoWorkspace: ({ route }) => hrefOf(route),
		Workspace: () => null,
	})
