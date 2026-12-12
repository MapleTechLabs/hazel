/**
 * The session as it changes (`Session`, `./session`): the one "who and where" a shell reads, and how
 * it is kept: the signed-in user (`user.me`, refreshed after a profile change) and their membership
 * in the chosen organization, live from the synced rows. Switching organization (`SwitchOrganization`,
 * a link into another one) is a new value here; the shell redraws on it, no restart. A session that
 * names no organization yet takes the user's first one once their organizations have synced, and
 * has none while they are in none: the gate (`./gate`) then onboards them.
 */
import { Component } from "@effect/ui"
import { ClientData, type EmptyHold, HazelRpc } from "@hazel/client-data"
import type { CurrentUser } from "@hazel/domain"
import type { OrganizationId } from "@hazel/schema"
import { and, eq } from "@tanstack/db"
import {
	Context,
	DateTime,
	Deferred,
	Duration,
	Effect,
	Layer,
	Match,
	Option,
	Queue,
	Ref,
	Stream,
	SubscriptionRef,
} from "effect"
import { SwitchOrganization } from "../shell/Chrome"
import { Navigator } from "./navigator"
import { AppRoute, hrefOf } from "./route"
import type { Session, SessionMember, SessionOrganization, SessionUser } from "./session"

export class CurrentSession extends Context.Service<
	CurrentSession,
	{
		/** The session now and after each change; `organization: null` when the user has none here. */
		readonly changes: Stream.Stream<Session>
		/**
		 * Moves to the user's organization at `orgSlug` (a link into it); `false` when they are not a
		 * member there.
		 */
		readonly switchTo: (orgSlug: string) => Effect.Effect<boolean>
	}
>()("hazel/app/CurrentSession") {}

/** A signed-out session: nobody, nowhere. */
export const SIGNED_OUT: Session = {
	auth: "SignedOut",
	user: null,
	organization: null,
	member: null,
	orgSlug: null,
}

/** `CurrentSession` before anyone signed in: the gate shows sign-in; no workspace to move to. */
export const signedOutSessionLayer = Layer.mergeAll(
	Layer.succeed(CurrentSession, {
		changes: Stream.make(SIGNED_OUT),
		switchTo: () => Effect.succeed(false),
	}),
	SwitchOrganization.layerWith(() => {}),
)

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

/** Succeeds once `hold` settles (at once when it has). */
export const settled = (hold: EmptyHold): Effect.Effect<void> =>
	Effect.acquireUseRelease(
		Effect.map(Deferred.make<void>(), (done) => ({
			done,
			// Subscribed before the first look, so a settle between the two is not missed.
			unsubscribe: hold.subscribe(() => {
				if (hold.isSettled()) Deferred.doneUnsafe(done, Effect.void)
			}),
		})),
		({ done }) => (hold.isSettled() ? Effect.void : Deferred.await(done)),
		({ unsubscribe }) => Effect.sync(unsubscribe),
	)

/** Whether `hold` has settled, now and at each change (the organizations' sources answering). */
export const settledChanges = (hold: EmptyHold): Stream.Stream<boolean> =>
	Stream.callback<boolean>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				// Subscribed before the first look, so a settle between the two is not missed.
				const unsubscribe = hold.subscribe(() => Queue.offerUnsafe(queue, hold.isSettled()))
				Queue.offerUnsafe(queue, hold.isSettled())
				return unsubscribe
			}),
			(unsubscribe) => Effect.sync(unsubscribe),
		),
	).pipe(Stream.changes)

/**
 * A session that names no organization: the user's first membership, read only while `hold` is
 * settled (a partial answer could name a newer one whose row synced first, at the start or after
 * sources are added later); then pinned with `pin` so it stays that one, and a membership lost
 * later is a session with none, not the next one. `memberships` only says when to look: each look
 * is `readNow`, the rows as they are at that moment, since a settle can arrive before the live
 * query has passed on the row that settled it.
 */
export const firstMembership = <A extends { readonly organization: { readonly id: OrganizationId } }>(
	hold: EmptyHold,
	memberships: Stream.Stream<A | undefined>,
	readNow: Effect.Effect<A | undefined>,
	pin: (id: OrganizationId) => Effect.Effect<void>,
): Stream.Stream<A | undefined> =>
	Stream.merge(memberships, settledChanges(hold)).pipe(
		Stream.filter(() => hold.isSettled()),
		Stream.mapEffect(() => readNow),
		Stream.tap((row) => (row === undefined ? Effect.void : pin(row.organization.id))),
	)

/** What picking a workspace from the list does. */
export type SwitchStep = { readonly _tag: "SetUp" } | { readonly _tag: "Back" } | { readonly _tag: "Enter" }

/**
 * A workspace with no slug yet opens its setup step; the one the session is in (with its
 * membership) goes back; anything else, the same one while its membership is missing included,
 * is entered (asked again), never a back that would pop the screen under the list.
 */
export const switchStep = (input: {
	readonly current: OrganizationId | null
	readonly isIn: boolean
	readonly organizationId: OrganizationId
	readonly slug: string | null
}): SwitchStep =>
	input.slug === null
		? { _tag: "SetUp" }
		: input.current === input.organizationId && input.isIn
			? { _tag: "Back" }
			: { _tag: "Enter" }

const epochMs = (value: Date | DateTime.Utc) =>
	value instanceof Date ? value.getTime() : DateTime.toEpochMillis(value)

/** The session's organization: the user's membership row in it, as the session shows it. */
const sessionOf = (user: SessionUser, row: MembershipRow | undefined): Session => ({
	auth: "SignedIn",
	user,
	organization: row?.organization ?? null,
	member: row?.member ?? null,
	orgSlug: row?.organization.slug ?? null,
})

/**
 * `CurrentSession` and `SwitchOrganization` for `me`, in `organizationId` (the one the app last
 * showed), or with `null` in their first organization once it has synced; and `refreshUser`.
 */
export const makeCurrentSession = (me: CurrentUser.Schema, organizationId: OrganizationId | null) =>
	Effect.gen(function* () {
		const data = yield* ClientData
		const rpc = yield* HazelRpc
		const user = yield* SubscriptionRef.make(userOf(me))
		const organization = yield* SubscriptionRef.make(organizationId)
		const { organizationMemberCollection, organizationCollection } = data.collections
		/** The user's membership in `orgId`, or in their first organization with none chosen. */
		const membershipIn = (orgId: OrganizationId | null) =>
			data.liveQueryStream<MembershipRow, MembershipRow | undefined>(
				(q) =>
					q
						.from({ member: organizationMemberCollection })
						.innerJoin({ org: organizationCollection }, ({ member, org }) =>
							eq(org.id, member.organizationId),
						)
						.where(({ member }) =>
							orgId === null
								? eq(member.userId, me.id)
								: and(eq(member.userId, me.id), eq(member.organizationId, orgId)),
						)
						.orderBy(({ member }) => member.createdAt, "asc")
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
				// At a cold start the organizations' sources may not have answered yet: no row then is
				// "not loaded", not "not a member" (which would show onboarding or the workspace list).
				{ holdEmptyUntil: data.orgSourcesSettled },
			)
		/** The user's first membership as the synced rows are now (what `membershipIn(null)` selects). */
		const firstMembershipNow = Effect.sync((): MembershipRow | undefined => {
			const rows = Array.from(organizationMemberCollection.values()).flatMap((member) => {
				const org =
					member.userId === me.id ? organizationCollection.get(member.organizationId) : undefined
				return org === undefined ? [] : [{ member, org }]
			})
			const first = rows.sort((a, b) => epochMs(a.member.createdAt) - epochMs(b.member.createdAt))[0]
			return first === undefined
				? undefined
				: {
						member: { id: first.member.id, role: first.member.role },
						organization: {
							id: first.org.id,
							name: first.org.name,
							slug: first.org.slug,
							logoUrl: first.org.logoUrl,
						},
					}
		})
		// The organization the session is in, with its membership: a pick of the same one from the
		// workspace list then goes back (More's "Switch workspace"), else it asks again.
		const current = yield* Ref.make<OrganizationId | null>(null)
		// A membership that is gone (removed, the organization deleted) is a session with none: the
		// shell then offers the user's organizations, never a dead one.
		const changes = Stream.zipLatest(
			SubscriptionRef.changes(user),
			SubscriptionRef.changes(organization).pipe(
				Stream.switchMap((orgId) =>
					orgId === null
						? firstMembership(
								data.orgSourcesSettled,
								membershipIn(null),
								firstMembershipNow,
								(id) =>
									// Only while none is chosen: a switch the user made meanwhile stands.
									SubscriptionRef.updateSome(organization, (chosen) =>
										chosen === null ? Option.some(id) : Option.none(),
									),
							)
						: membershipIn(orgId),
				),
			),
		).pipe(
			Stream.tap(([, row]) => Ref.set(current, row?.organization.id ?? null)),
			Stream.map(([sessionUser, row]) => sessionOf(sessionUser, row)),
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
		const switchOrganization = SwitchOrganization.toLayer(
			Effect.map(
				Effect.service(Navigator),
				(navigator) =>
					({ organizationId: picked, slug }) =>
						Effect.gen(function* () {
							const isIn = yield* Ref.get(current)
							yield* Match.valueTags(
								switchStep({
									current: isIn,
									isIn: isIn !== null,
									organizationId: picked,
									slug,
								}),
								{
									// Its routes need a slug: its setup step first (the web's too).
									// The session stays: the step goes to `/<slug>` once it has one, which enters it.
									SetUp: () =>
										navigator.open(
											hrefOf(
												AppRoute.OnboardingSetupOrganization({
													orgId: Option.some(picked),
												}),
											),
										),
									// The workspace the user is in (More's list): back to where they were.
									Back: () => navigator.back,
									// Another one, or this one's membership asked again.
									Enter: () => SubscriptionRef.set(organization, picked),
								},
							)
							return Component.noop
						}),
			),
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
				switchOrganization,
			),
			/** The session's organization each time it moves to another one (none while it has none). */
			organizations: changes.pipe(
				Stream.map((session) => session.organization?.id),
				Stream.filter((id): id is OrganizationId => id !== undefined),
				Stream.changes,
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
