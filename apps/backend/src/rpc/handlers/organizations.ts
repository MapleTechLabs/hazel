import {
	InstanceAccessConfig,
	isInstanceAdmin,
	ORG_CREATION_REFUSED_MESSAGE,
	type InstanceAccess,
} from "@hazel/auth/instance-access"
import { ChannelMemberRepo, ChannelRepo, OrganizationMemberRepo, OrganizationRepo } from "@hazel/backend-core"
import { Database, SQLite, schema } from "@hazel/db"
import { CurrentUser, InternalServerError, UnauthorizedError, withRemapDbErrors } from "@hazel/domain"
import { normalizeDomain } from "@hazel/domain/customers"
import {
	AlreadyMemberError,
	OrganizationNotFoundError,
	OrganizationResponse,
	OrganizationRpcs,
	OrganizationSlugAlreadyExistsError,
	PublicInviteDisabledError,
	PublicOrganizationInfo,
	type WorkspaceSuggestion,
} from "@hazel/domain/rpc"
import { OrganizationId, type UserId } from "@hazel/schema"
import { Effect, Layer, Match, Option } from "effect"
import { generateTransactionId } from "../../lib/create-transactionId"
import { currentObject } from "../../lib/current-object"
import { OrganizationPolicy } from "../../policies/organization-policy"
import { Directory } from "../../services/directory"
import { peopleOnly } from "../../services/invitations"
import { ContextDev, type ContextDevApi } from "../../worker/objects/customers/enrichment/client"
import { forwardRpc } from "../../worker/objects/forward"
import { orgTarget } from "../../worker/objects/kinds"
import { publishOrgChannelsRemoval, syncMemberAccess } from "../../worker/objects/org/channel-access"
import { publishOrgIndex, publishOrgRemoval } from "../../worker/objects/org/organization"
import { projectUsers } from "../../worker/objects/org/projections"
import { orInternalServerError } from "../../lib/infra-errors"

const UNKNOWN_ORGANIZATION_ID = "00000000-0000-4000-8000-000000000000" as OrganizationId

const slugTaken = (slug: string) =>
	new OrganizationSlugAlreadyExistsError({
		message: `Organization slug '${slug}' is already taken`,
		slug,
	})

const toResponse = (
	organization: schema.Organization,
	transactionId: OrganizationResponse["transactionId"],
) =>
	new OrganizationResponse({
		data: {
			...organization,
			settings: organization.settings as { readonly [x: string]: unknown } | null,
		},
		transactionId,
	})

/** Whether `email` may create an organization under the install's `ORG_CREATION`. */
export const mayCreateOrganization = (access: InstanceAccess, email: string): boolean =>
	Match.value(access.orgCreation).pipe(
		Match.when("anyone", () => true),
		Match.when("admins", () => isInstanceAdmin(access.instanceAdminEmails, email)),
		Match.exhaustive,
	)

/**
 * `ORG_CREATION=admins` limits creating organizations to `INSTANCE_ADMIN_EMAILS`
 * (`@hazel/auth/instance-access`); joining an existing one (invitation, public invite) is not.
 */
export const requireOrgCreationAllowed = Effect.gen(function* () {
	const access = yield* InstanceAccessConfig.pipe(
		Effect.catchTag("ConfigError", (cause) =>
			Effect.fail(
				InternalServerError.withCause({
					message: "Could not read the instance access settings",
					cause,
				}),
			),
		),
	)
	const currentUser = yield* CurrentUser.Context
	if (mayCreateOrganization(access, currentUser.email)) return
	yield* Effect.logInfo("[organization] refused organization.create: not an instance admin", {
		userId: currentUser.id,
	})
	return yield* new UnauthorizedError({
		message: ORG_CREATION_REFUSED_MESSAGE,
		detail: "Organization creation on this instance is limited to its admins (ORG_CREATION=admins)",
	})
})

/**
 * The workspace to suggest to whoever signed in as `email`: the company context.dev knows at the
 * address's domain. Only the domain leaves Hazel, never the address. `null` (nothing to suggest)
 * when the domain is a mail provider's or not a hostname, context.dev knows no company with a name
 * there, or the lookup is off or fails: a suggestion is a convenience, and onboarding goes on
 * without it.
 */
export const suggestWorkspaceFor = Effect.fn("Organization.suggestWorkspaceFor")(function* (
	contextDev: ContextDevApi,
	email: string,
) {
	const domain = normalizeDomain(email.slice(email.lastIndexOf("@") + 1))
	if (!contextDev.enabled || domain === null) return null
	const found = yield* contextDev.lookup(domain, { fresh: false, quick: true }).pipe(
		Effect.catchTag("EnrichmentLookupError", (error) =>
			Effect.logInfo("[organization] no workspace suggestion: the lookup failed", {
				reason: error.reason,
			}).pipe(Effect.as(null)),
		),
	)
	const profile = found?.profile ?? null
	if (profile === null || profile.name === null) return null
	const suggestion: WorkspaceSuggestion = {
		domain: profile.domain,
		name: profile.name,
		logoUrl: profile.logoUrl,
		employeeRange: profile.employeeRange,
	}
	return suggestion
})

/** The object's own organization id; `None` on the directory path. */
const objectOrganizationId = Effect.map(currentObject, (object) =>
	Option.isSome(object) && object.value.kind === "org"
		? Option.some(OrganizationId.make(object.value.id))
		: Option.none<OrganizationId>(),
)

/**
 * Organization RPC handlers.
 *
 * - `organization.create` / `organization.joinViaPublicInvite` arrive on the directory path
 *   (`rpc/routing.ts`): the slug is resolved in `org_index` (D1), then the same RPC is forwarded
 *   to the `OrgObject` (`forwardRpc`), which writes its rows and projects them (membership,
 *   channel access, `org_index`, `user_organizations`) through its outbox.
 * - `organization.getBySlugPublic` answers from `org_index` and `membership_index` alone.
 * - update / delete / setSlug / setPublicMode run in the `OrgObject` and reproject `org_index`.
 *
 * Slugs are unique across objects only through `org_index`: a write checks it, so two orgs racing
 * for one slug can both win (accepted; the index keeps the last).
 */
export const OrganizationRpcLive = OrganizationRpcs.toLayer(
	Effect.gen(function* () {
		const db = yield* Database.Database
		const directory = yield* Directory
		const organizationRepo = yield* OrganizationRepo
		const organizationPolicy = yield* OrganizationPolicy
		const channelRepo = yield* ChannelRepo
		const channelMemberRepo = yield* ChannelMemberRepo
		const organizationMemberRepo = yield* OrganizationMemberRepo
		const contextDev = yield* ContextDev

		/** `slug` belongs to another live organization than `self`. */
		const requireFreeSlug = (slug: string | null | undefined, self?: OrganizationId) =>
			Effect.gen(function* () {
				if (!slug) return
				const owner = yield* directory.orgBySlug(slug)
				if (Option.isSome(owner) && owner.value.id !== self) return yield* slugTaken(slug)
			})

		const localOrganization = (id: OrganizationId) =>
			db.first(
				SQLite.from(schema.organizationsTable)
					.select()
					.where(($) => [$.id.eq(id), $.deletedAt.isNull()])
					.limit(1),
			)

		/** Join the org as `role` (its `general` channel too) and project the membership. */
		const join = Effect.fn("Organization.join")(function* (
			organizationId: OrganizationId,
			role: "owner" | "member",
		) {
			const currentUser = yield* CurrentUser.Context
			yield* projectUsers([currentUser.id])
			yield* organizationMemberRepo.upsertByOrgAndUser({
				organizationId,
				userId: currentUser.id,
				role,
				nickname: undefined,
				joinedAt: new Date(),
				invitedBy: null,
				deletedAt: null,
			})
			return currentUser
		})

		/** Joining by link is for people: an install makes a bot a member. After `projectUsers`. */
		const requirePerson = Effect.fn("Organization.requirePerson")(function* (userId: UserId) {
			const user = yield* db.first(
				SQLite.from(schema.usersTable)
					.select("userType")
					.where(($) => [$.id.eq(userId)])
					.limit(1),
			)
			if (Option.isSome(user) && user.value.userType === "machine") return yield* peopleOnly()
		})

		/** Update the org row (after `check`) and reproject `org_index`. */
		const update = <E, R>(
			id: OrganizationId,
			patch: Parameters<typeof organizationRepo.update>[0],
			check: Effect.Effect<void, E, R>,
		) =>
			db.transaction(
				Effect.gen(function* () {
					yield* organizationPolicy.canUpdate(id)
					yield* check
					const updated = yield* organizationRepo.update(patch)
					yield* publishOrgIndex(id)
					return toResponse(updated, yield* generateTransactionId())
				}),
			)

		return {
			"organization.create": (payload) =>
				Effect.gen(function* () {
					const self = yield* objectOrganizationId
					if (Option.isNone(self)) {
						// Directory path: claim an id, then let the new OrgObject create itself.
						yield* requireOrgCreationAllowed
						yield* requireFreeSlug(payload.slug)
						yield* organizationPolicy.canCreate
						const id = OrganizationId.make(crypto.randomUUID())
						return yield* forwardRpc<
							OrganizationResponse,
							OrganizationSlugAlreadyExistsError | InternalServerError
						>(orgTarget(id), "organization.create", payload)
					}

					const id = self.value
					return yield* db.transaction(
						Effect.gen(function* () {
							const existing = yield* localOrganization(id)
							if (Option.isSome(existing)) {
								return yield* new InternalServerError({
									message: `Organization ${id} already exists`,
								})
							}
							yield* organizationPolicy.canCreate
							// Checked again here: the object is the authority for its own rows.
							yield* requireOrgCreationAllowed
							const [created] = yield* db.run(
								SQLite.insertInto(schema.organizationsTable)
									.values({
										id,
										name: payload.name,
										slug: payload.slug,
										logoUrl: payload.logoUrl,
										settings: (payload.settings ?? null) as Record<
											string,
											unknown
										> | null,
										isPublic: false,
										deletedAt: null,
									})
									.returning(),
							)
							const owner = yield* join(id, "owner")
							yield* organizationRepo.setupDefaultChannels(id, owner.id)
							yield* syncMemberAccess(owner.id, id)
							yield* publishOrgIndex(id)
							return toResponse(created!, yield* generateTransactionId())
						}),
					)
				}).pipe(withRemapDbErrors("Organization", "create")),

			// Rate limited in the api Worker (`rateLimits` in `rpc/routing.ts`): each lookup that
			// finds a company costs credits.
			"organization.suggestion": Effect.fn("Organization.suggestion")(function* () {
				const currentUser = yield* CurrentUser.Context
				return yield* suggestWorkspaceFor(contextDev, currentUser.email)
			}),

			"organization.update": ({ id, ...payload }) =>
				update(id, { id, ...payload }, requireFreeSlug(payload.slug, id)).pipe(
					withRemapDbErrors("Organization", "update"),
				),

			"organization.delete": ({ id }) =>
				db
					.transaction(
						Effect.gen(function* () {
							yield* organizationPolicy.canDelete(id)
							yield* organizationRepo.softDelete(id)
							yield* publishOrgRemoval(id)
							yield* publishOrgChannelsRemoval(id)
							return { transactionId: yield* generateTransactionId() }
						}),
					)
					.pipe(withRemapDbErrors("Organization", "delete")),

			"organization.setSlug": ({ id, slug }) =>
				update(id, { id, slug }, requireFreeSlug(slug, id)).pipe(
					withRemapDbErrors("Organization", "update"),
				),

			"organization.setPublicMode": ({ id, isPublic }) =>
				update(id, { id, isPublic }, Effect.void).pipe(withRemapDbErrors("Organization", "update")),

			"organization.getBySlugPublic": Effect.fn("Organization.getBySlugPublic")(function* ({ slug }) {
				const org = yield* directory.orgBySlug(slug)
				if (Option.isNone(org) || !org.value.isPublic) return null
				const memberCount = yield* directory.memberCount(org.value.id)
				// The logo lives with the org; the join page shows the initial without it.
				return new PublicOrganizationInfo({
					id: org.value.id,
					name: org.value.name,
					slug: org.value.slug,
					logoUrl: null,
					memberCount,
				})
			}, orInternalServerError("Error fetching organization")),

			"organization.joinViaPublicInvite": ({ slug }) =>
				Effect.gen(function* () {
					const self = yield* objectOrganizationId
					if (Option.isNone(self)) {
						const indexed = yield* directory.orgBySlug(slug)
						if (Option.isNone(indexed)) {
							return yield* new OrganizationNotFoundError({
								organizationId: UNKNOWN_ORGANIZATION_ID,
							})
						}
						return yield* forwardRpc<
							OrganizationResponse,
							| OrganizationNotFoundError
							| PublicInviteDisabledError
							| AlreadyMemberError
							| UnauthorizedError
						>(orgTarget(indexed.value.id), "organization.joinViaPublicInvite", { slug })
					}

					return yield* db.transaction(
						Effect.gen(function* () {
							const currentUser = yield* CurrentUser.Context
							const orgOption = yield* localOrganization(self.value)
							if (Option.isNone(orgOption) || orgOption.value.slug !== slug) {
								return yield* new OrganizationNotFoundError({
									organizationId: UNKNOWN_ORGANIZATION_ID,
								})
							}
							const org = orgOption.value
							if (!org.isPublic) {
								return yield* new PublicInviteDisabledError({ organizationId: org.id })
							}
							const existingMember = yield* organizationMemberRepo.findByOrgAndUser(
								org.id,
								currentUser.id,
							)
							if (Option.isSome(existingMember)) {
								return yield* new AlreadyMemberError({
									organizationId: org.id,
									organizationSlug: org.slug,
								})
							}

							yield* join(org.id, "member")
							yield* requirePerson(currentUser.id)
							const general = yield* channelRepo.findByOrgAndName(org.id, "general")
							if (Option.isSome(general)) {
								yield* channelMemberRepo.insert({
									channelId: general.value.id,
									userId: currentUser.id,
									isHidden: false,
									isMuted: false,
									isFavorite: false,
									lastSeenMessageId: null,
									notificationCount: 0,
									joinedAt: new Date(),
									deletedAt: null,
								})
							}
							yield* syncMemberAccess(currentUser.id, org.id)
							return toResponse(org, yield* generateTransactionId())
						}),
					)
				}).pipe(withRemapDbErrors("Organization", "update")),
		}
	}),
).pipe(Layer.provide(ContextDev.layer))
