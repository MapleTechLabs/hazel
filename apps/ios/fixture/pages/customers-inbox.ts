import { ISSUE_SLAS, ISSUES } from "../../../web-foldkit/src/test/fixtures/issues"
import { JONAS, MAYA, NOW as LAB_NOW } from "../../../web-foldkit/src/test/fixtures/customers"
import { customersRpcs, seedCustomers } from "../customers-seed"
import type { FixtureServer } from "../fixture-socket"
import type { PageFixture } from "../page-fixture"
import { adaUserId, orgId, userRows } from "../snapshot"

/**
 * `/hazel/customers/inbox`: the lab's support issues (`test/fixtures/issues.ts`) over its accounts,
 * moved to the harness's pinned clock; Maya's issues are the signed-in member's, Jonas's a teammate's.
 */

const SHIFT = Date.parse("2026-11-26T15:00:00Z") - LAB_NOW.getTime()
const graceUserId = userRows[1]?.id ?? adaUserId
const member = (id: string | null) => (id === MAYA.id ? adaUserId : id === JONAS.id ? graceUserId : id)

const iso = (ms: number | null) => (ms === null ? null : new Date(ms + SHIFT).toISOString())

/** Every clock instant in an SLA state, moved by `SHIFT` (`*At`, `runningSince`; never a duration). */
const shifted = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(shifted)
	if (value === null || typeof value !== "object") return value
	return Object.fromEntries(
		Object.entries(value).map(([key, field]) => [
			key,
			typeof field === "number" && (key.endsWith("At") || key === "runningSince")
				? field + SHIFT
				: shifted(field),
		]),
	)
}

const issueRows = ISSUES.map((issue) => ({
	id: issue.id,
	organizationId: orgId,
	accountId: issue.accountId,
	sourceChannelId: issue.sourceChannelId,
	rootMessageId: issue.rootMessageId,
	threadChannelId: issue.threadChannelId,
	joinedMessageIds: issue.joinedMessageIds,
	openedByUserId: issue.openedByUserId,
	createdByUserId: issue.createdByUserId,
	title: issue.title,
	status: issue.status,
	triage: issue.triage,
	triageScore: null,
	triagedByUserId: member(issue.triagedByUserId),
	priority: issue.priority,
	assigneeUserId: member(issue.assigneeUserId),
	tags: issue.tags,
	openedAt: iso(issue.openedAtMs),
	firstCustomerMessageAt: iso(issue.firstCustomerMessageAtMs),
	lastCustomerMessageAt: iso(issue.lastCustomerMessageAtMs),
	firstTeamReplyAt: iso(issue.firstTeamReplyAtMs),
	lastTeamReplyAt: iso(issue.lastTeamReplyAtMs),
	lastMessageAt: iso(issue.lastMessageAtMs),
	closedAt: iso(issue.closedAtMs),
	closedByUserId: null,
	reopenCount: issue.reopenCount,
	reopenedAt: null,
	messageCount: issue.messageCount,
	createdAt: iso(issue.openedAtMs),
	updatedAt: iso(issue.lastMessageAtMs),
	deletedAt: null,
}))

const slaRows = ISSUE_SLAS.map((sla) => ({
	id: sla.id,
	organizationId: orgId,
	accountId: sla.accountId,
	policyId: null,
	policyName: sla.policyName,
	targets: sla.targets,
	hours: "always",
	warnBeforePct: 25,
	state: shifted(sla.state),
	nextAlertAt: null,
	createdAt: iso(LAB_NOW.getTime()),
	updatedAt: iso(LAB_NOW.getTime()),
}))

const seed = (server: FixtureServer) => {
	seedCustomers(server)
	server.write("customers", orgId, "customer_issues", issueRows)
	server.write("customers", orgId, "customer_issue_slas", slaRows)
}

const fixture: PageFixture = { seed, rpcs: customersRpcs }

export default fixture
