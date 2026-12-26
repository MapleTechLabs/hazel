/**
 * Integration connections in flight, recorded in the `OrgObject` while the person is at the provider
 * (`_object_meta`, no synced table). The callback finishes a flow by its id: once, within
 * `FLOW_MAX_AGE`, for the person and browser session that started it, with the role it needs.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { IntegrationConnection } from "@hazel/domain/models"
import { UserId } from "@hazel/schema"
import { Duration, Effect, Option, Schema } from "effect"
import { isAdminOrOwner } from "../../../lib/policy-utils"
import { defineCall } from "../calls"
import { readObjectMeta, writeObjectMeta } from "../meta"
import { requireOrganizationId } from "./integrations"

/** How long someone has to come back from the provider. */
export const FLOW_MAX_AGE = Duration.minutes(15)

const FLOWS_KEY = "connectFlows"
/** Kept per person: a new flow drops the oldest over this. */
const MAX_OPEN_FLOWS = 20

const Flow = Schema.Struct({
	id: Schema.String,
	provider: IntegrationConnection.IntegrationProvider,
	userId: UserId,
	level: IntegrationConnection.ConnectionLevel,
	/** The browser session it started in; null when a native app started it. */
	sessionId: Schema.NullOr(Schema.String),
	startedAt: Schema.Finite,
	/** What the OAuth broker handed back, still sealed, until the person's browser collects it. */
	handBack: Schema.optionalKey(Schema.String),
})
const FlowsJson = Schema.fromJsonString(Schema.Array(Flow))

export class ConnectFlowRefusedError extends Schema.TaggedError<
	ConnectFlowRefusedError,
	{ readonly brand: unique symbol }
>()("ConnectFlowRefusedError", {
	/** `unknown`: never started, finished, expired, or someone else's. */
	reason: Schema.Literals(["unknown", "not_a_member", "not_allowed"]),
}) {}

const { id: _id, startedAt: _startedAt, handBack: _handBack, ...Start } = Flow.fields

export const StartConnectFlowCall = defineCall("org.startConnectFlow", "org", {
	payload: Schema.Struct(Start),
	success: Schema.Struct({ id: Schema.String }),
	error: ConnectFlowRefusedError,
})

export const FinishConnectFlowCall = defineCall("org.finishConnectFlow", "org", {
	payload: Schema.Struct({
		id: Schema.String,
		provider: Flow.fields.provider,
		userId: UserId,
		sessionId: Schema.NullOr(Schema.String),
	}),
	success: Schema.Struct({
		level: Flow.fields.level,
		startedAt: Schema.Finite,
		handBack: Schema.NullOr(Schema.String),
	}),
	error: ConnectFlowRefusedError,
})

/** Keeps the broker's hand-back with its flow, which answers to the returned id from then on. */
export const HoldHandBackCall = defineCall("org.holdHandBack", "org", {
	payload: Schema.Struct({
		id: Schema.String,
		provider: Flow.fields.provider,
		userId: UserId,
		handBack: Schema.String,
	}),
	success: Schema.Struct({ id: Schema.String }),
	error: ConnectFlowRefusedError,
})

/** The organization's own connection is its admins' to make, a personal one any member's. */
const requireConnector = Effect.fn("OrgObject.requireConnector")(function* (
	flow: Pick<typeof Flow.Type, "provider" | "userId" | "level">,
) {
	const organizationId = yield* requireOrganizationId
	const db = yield* Database.Database
	const member = yield* db.first(
		SQLite.from(schema.organizationMembersTable)
			.select("role")
			.where(($) => [
				$.organizationId.eq(organizationId),
				$.userId.eq(flow.userId),
				$.deletedAt.isNull(),
			])
			.limit(1),
	)
	if (Option.isNone(member)) return yield* new ConnectFlowRefusedError({ reason: "not_a_member" })
	// A GitHub App installation is the organization's at either level.
	const personal = flow.level === "user" && flow.provider !== "github"
	if (!personal && !isAdminOrOwner(member.value.role)) {
		return yield* new ConnectFlowRefusedError({ reason: "not_allowed" })
	}
})

const decodeFlows = Schema.decodeOption(FlowsJson)

/**
 * The flows still in flight; the expired ones go with the next write. A record this release cannot
 * read holds none: those flows are refused, and the next start replaces it.
 */
const openFlows = Effect.gen(function* () {
	const stored = yield* readObjectMeta(FLOWS_KEY)
	const flows = Option.getOrElse(Option.flatMap(stored, decodeFlows), () => [])
	const since = Date.now() - Duration.toMillis(FLOW_MAX_AGE)
	return flows.filter((flow) => flow.startedAt >= since)
})

const saveFlows = (flows: ReadonlyArray<typeof Flow.Type>) =>
	Schema.encodeEffect(FlowsJson)(flows).pipe(Effect.flatMap((json) => writeObjectMeta(FLOWS_KEY, json)))

export const startConnectFlow = Effect.fn("OrgObject.startConnectFlow")(function* (
	payload: typeof StartConnectFlowCall.payload.Type,
) {
	yield* requireConnector(payload)
	const db = yield* Database.Database
	const id = crypto.randomUUID()
	yield* db.transaction(
		Effect.flatMap(openFlows, (flows) => {
			const own = flows.filter((flow) => flow.userId === payload.userId).slice(1 - MAX_OPEN_FLOWS)
			const others = flows.filter((flow) => flow.userId !== payload.userId)
			return saveFlows([...others, ...own, { ...payload, id, startedAt: Date.now() }])
		}),
	)
	return { id }
})

export const finishConnectFlow = Effect.fn("OrgObject.finishConnectFlow")(function* (
	payload: typeof FinishConnectFlowCall.payload.Type,
) {
	const db = yield* Database.Database
	const found = yield* db.transaction(
		Effect.gen(function* () {
			const flows = yield* openFlows
			const flow = flows.find(
				(open) =>
					open.id === payload.id &&
					open.provider === payload.provider &&
					open.userId === payload.userId &&
					(open.sessionId === null || open.sessionId === payload.sessionId),
			)
			if (flow !== undefined) yield* saveFlows(flows.filter((open) => open !== flow))
			return flow
		}),
	)
	if (found === undefined) return yield* new ConnectFlowRefusedError({ reason: "unknown" })
	yield* requireConnector(found)
	return { level: found.level, startedAt: found.startedAt, handBack: found.handBack ?? null }
})

export const holdHandBack = Effect.fn("OrgObject.holdHandBack")(function* (
	payload: typeof HoldHandBackCall.payload.Type,
) {
	const db = yield* Database.Database
	const id = crypto.randomUUID()
	const held = yield* db.transaction(
		Effect.gen(function* () {
			const flows = yield* openFlows
			const flow = flows.find(
				(open) =>
					open.id === payload.id &&
					open.provider === payload.provider &&
					open.userId === payload.userId,
			)
			if (flow === undefined) return false
			const others = flows.filter((open) => open !== flow)
			yield* saveFlows([...others, { ...flow, id, handBack: payload.handBack }])
			return true
		}),
	)
	if (!held) return yield* new ConnectFlowRefusedError({ reason: "unknown" })
	return { id }
})
