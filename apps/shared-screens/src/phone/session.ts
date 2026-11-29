// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The phone's session (`CurrentSession`): the signed-in user and their membership in the chosen
 * organization, live from the synced rows. `SwitchOrganization` (the org switcher) changes the
 * organization and `refreshUser` asks `user.me` again (after a profile change); the shell follows.
 */
import { Component } from "@effect/ui"
import { ClientData, HazelRpc } from "@hazel/client-data"
import type { CurrentUser } from "@hazel/domain"
import type { OrganizationId } from "@hazel/schema"
import { and, eq } from "@tanstack/db"
import { Duration, Effect, Layer, Match, Option, Ref, Stream, SubscriptionRef } from "effect"
import { prefetchChannels } from "./prefetch"
import { CurrentSession } from "../app/current-session"
import { Navigator } from "../app/navigator"
import { AppRoute, hrefOf } from "../app/route"
import type { Session, SessionMember, SessionOrganization, SessionUser } from "../app/session"
import { SwitchOrganization } from "../shell/Chrome"

interface MembershipRow {
	readonly member: { readonly id: SessionMember["id"]; readonly role: SessionMember["role"] }
	readonly organization: SessionOrganization
}

/** The session's user, from `user.me`. */
export const userOf = (me: CurrentUser.Schema): SessionUser => ({
	id: me.id,
	firstName: me.firstName ?? "",
	lastName: me.lastName ?? "",
	email: me.email,
	avatarUrl: me.avatarUrl ?? null,
	isOnboarded: me.isOnboarded,
})

/** How long a link into a workspace waits for its membership row before it says "not in it". */
const MEMBERSHIP_WAIT = Duration.seconds(5)

/** The first membership `found` answers within `within`; none when it never does. */
export const awaitMembership = <A>(
	found: Stream.Stream<A | undefined>,
	within: Duration.Duration,
): Effect.Effect<Option.Option<A>> =>
	found.pipe(
		Stream.filter((id): id is A => id !== undefined),
		Stream.runHead,
		Effect.timeoutOption(within),
		Effect.map(Option.flatten),
	)

/** What picking a workspace from the list does. */
export type SwitchStep = { readonly _tag: "SetUp" } | { readonly _tag: "Back" } | { readonly _tag: "Enter" }

/**
 * A workspace with no slug yet opens its setup step; the one the session is in (with its
 * membership) goes back; anything else, the same one while its membership is missing included,
 * is entered (asked again), never a back that would pop the screen under the list.
 */
export const switchStep = (input: {
	readonly current: OrganizationId
	readonly isIn: boolean
	readonly organizationId: OrganizationId
	readonly slug: string | null
}): SwitchStep =>
	input.slug === null
		? { _tag: "SetUp" }
		: input.current === input.organizationId && input.isIn
			? { _tag: "Back" }
			: { _tag: "Enter" }

/** `CurrentSession` and `SwitchOrganization` for `me` in `organizationId`, and `refreshUser`. */
export const makePhoneSession = (me: CurrentUser.Schema, organizationId: OrganizationId) =>
	Effect.gen(function* () {
		const data = yield* ClientData
		const rpc = yield* HazelRpc
		const user = yield* SubscriptionRef.make(userOf(me))
		const organization = yield* SubscriptionRef.make(organizationId)
		const { organizationMemberCollection, organizationCollection } = data.collections
		const membershipIn = (orgId: OrganizationId) =>
			data.liveQueryStream<MembershipRow, MembershipRow | undefined>(
				(q) =>
					q
						.from({ member: organizationMemberCollection })
						.innerJoin({ org: organizationCollection }, ({ member, org }) =>
							eq(org.id, member.organizationId),
						)
						.where(({ member }) =>
							and(eq(member.userId, me.id), eq(member.organizationId, orgId)),
						)
						.select(({ member, org }) => ({
							member: { id: member.id, role: member.role },
							organization: {
								id: org.id,
								name: org.name,
								slug: org.slug,
								logoUrl: org.logoUrl,
							},
						})),
				(rows) => rows[0],
				// At a cold start the organization's source may not have answered yet: no row then is
				// "not loaded", not "not a member" (which would show the workspace list for a moment).
				{ holdEmptyUntil: data.orgSourcesSettled },
			)
		// Whether the session now has its membership: a pick of the same organization from the
		// workspace list then goes back (More's "Switch workspace"), else it asks again.
		const hasMembership = yield* Ref.make(false)
		// A membership that is gone (removed, the organization deleted) is a session with none: the
		// shell then offers the user's organizations, never a dead one.
		const changes = Stream.zipLatest(
			SubscriptionRef.changes(user),
			SubscriptionRef.changes(organization).pipe(Stream.switchMap(membershipIn)),
		).pipe(
			Stream.tap(([, row]) => Ref.set(hasMembership, row !== undefined)),
			Stream.map(([sessionUser, row]): Session => ({
				auth: "SignedIn",
				user: sessionUser,
				organization: row?.organization ?? null,
				member: row?.member ?? null,
				orgSlug: row?.organization.slug ?? null,
			})),
		)
		/**
		 * The user's membership in the organization at `orgSlug`, from the synced rows. Just joined
		 * (`/join/<slug>` goes there next), its row arrives a moment after the answer: it is awaited.
		 */
		const organizationAt = (orgSlug: string) =>
			awaitMembership(
				data.liveQueryStream<{ readonly id: OrganizationId }, OrganizationId | undefined>(
					(q) =>
						q
							.from({ member: organizationMemberCollection })
							.innerJoin({ org: organizationCollection }, ({ member, org }) =>
								eq(org.id, member.organizationId),
							)
							.where(({ member, org }) => and(eq(member.userId, me.id), eq(org.slug, orgSlug)))
							.select(({ org }) => ({ id: org.id })),
					(rows) => rows[0]?.id,
				),
				MEMBERSHIP_WAIT,
			)
		return {
			layer: Layer.mergeAll(
				Layer.succeed(CurrentSession, {
					changes,
					switchTo: (orgSlug) =>
						organizationAt(orgSlug).pipe(
							Effect.flatMap(
								Option.match({
									onNone: () => Effect.succeed(false),
									onSome: (id) => Effect.as(SubscriptionRef.set(organization, id), true),
								}),
							),
						),
				}),
				SwitchOrganization.toLayer(
					Effect.map(
						Effect.service(Navigator),
						(navigator) =>
							({ organizationId, slug }) =>
								Effect.gen(function* () {
									const current = yield* SubscriptionRef.get(organization)
									const isIn = yield* Ref.get(hasMembership)
									yield* Match.valueTags(
										switchStep({ current, isIn, organizationId, slug }),
										{
											// Its routes need a slug: its setup step first (the web's too).
											// The session stays: the step goes to `/<slug>` once it has one, which enters it.
											SetUp: () =>
												navigator.open(
													hrefOf(
														AppRoute.OnboardingSetupOrganization({
															orgId: Option.some(organizationId),
														}),
													),
												),
											// The workspace the user is in (More's list): back to where they were.
											Back: () => navigator.back,
											// Another one, or this one's membership asked again.
											Enter: () => SubscriptionRef.set(organization, organizationId),
										},
									)
									return Component.noop
								}),
					),
				),
			),
			/** The current organization's likely-next channels kept syncing while it runs (`./prefetch`). */
			prefetch: SubscriptionRef.changes(organization).pipe(
				Stream.switchMap((orgId) => prefetchChannels(orgId, me.id)),
				Stream.provideService(ClientData, data),
				Stream.runDrain,
			),
			/** A fresh `user.me` answer, into the session (a changed name or avatar). */
			setUser: (fresh: CurrentUser.Schema) => SubscriptionRef.set(user, userOf(fresh)),
			/** `user.me` again, into the session (a changed name or avatar); whether it answered. */
			refreshUser: rpc("user.me", undefined).pipe(
				Effect.flatMap((fresh) => SubscriptionRef.set(user, userOf(fresh))),
				Effect.as(true),
				Effect.orElseSucceed(() => false),
			),
		}
	})
