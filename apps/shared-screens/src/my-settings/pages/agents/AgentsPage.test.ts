// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
import { Component } from "@effect/ui"
import { Scene, Story } from "@effect/ui/testing"
import { Effect } from "effect"
import { AgentGrantId } from "@hazel/schema"
import { describe, expect, test } from "vitest"
import { ShowToast } from "../../../app/requests"
import { successToast } from "../../../modals/feedback"
import { button, byProp, field, typed } from "../../../modals/test-support"
import {
	AgentsMessage as M,
	AgentsPageNoDeps,
	CreateAgentToken,
	FetchAgentGrants,
	type Grant,
	restoreAgents,
	RevokeAgentGrant,
} from "./AgentsPage"

/** Agents: the MCP URL, tokens shown once, and agents revoked after a second press. */

const raycast: Grant = {
	id: AgentGrantId.make("5a1e0c2b-0000-4000-8000-000000000001"),
	kind: "oauth",
	name: "Raycast",
	scopes: ["messages:read", "messages:write"],
	createdAtMs: Date.UTC(2026, 10, 10),
	lastUsedAtMs: null,
}
const nowMs = Date.UTC(2026, 10, 26)
const loaded = () =>
	Scene.start(AgentsPageNoDeps, { nowMs })
		.expectExact(FetchAgentGrants.make({}))
		.resolve(FetchAgentGrants, M.SucceededFetchGrants({ grants: [raycast], mcpUrl: "https://api/mcp" }))

describe("agents page", () => {
	test("a failed load offers a retry", () => {
		Scene.start(AgentsPageNoDeps, { nowMs })
			.resolve(FetchAgentGrants, M.FailedFetchGrants({ reason: "Offline" }))
			.fire(button("Try again"), "press")
			.expectExact(FetchAgentGrants.make({}))
			.resolve(FetchAgentGrants, M.SucceededFetchGrants({ grants: [], mcpUrl: "https://api/mcp" }))
			.expect(byProp("text", "tone", "muted"))
			.toExist()
	})

	test("a token is created once, shown, and no second one until it is dismissed", () => {
		const s = loaded()
		expect(s.get(button("Create token")).props?.["disabled"]).toBe(true)
		s.fire(field("Name"), "change", typed("  Laptop "))
			.fire(byProp("choiceGroup", "label", "Access"), "change", { selected: ["read_customers"] })
			.fire(button("Create token"), "press")
			.expectExact(CreateAgentToken.make({ name: "Laptop", access: "read_customers" }))
			.resolve(
				CreateAgentToken,
				M.SucceededCreateToken({
					token: { name: "Laptop", token: "hzl_secret" },
					grant: {
						...raycast,
						id: AgentGrantId.make("5a1e0c2b-0000-4000-8000-000000000002"),
						kind: "token",
						name: "Laptop",
					},
				}),
			)
			.expect(byProp("banner", "title", 'Token "Laptop" created'))
			.toExist()
		expect(s.get(field("Name")).props?.["disabled"]).toBe(true)
		s.fire(button("Done"), "press")
			.expect(byProp("banner", "title", 'Token "Laptop" created'))
			.toBeAbsent()
	})

	test("Revoke asks first, then disconnects and drops the row", () => {
		loaded()
			.fire(button("Revoke"), "press")
			.expectNone()
			.fire(button("Disconnect"), "press")
			.expectExact(RevokeAgentGrant.make({ grantId: raycast.id }))
			.resolve(RevokeAgentGrant, M.SucceededRevoke({ grantId: raycast.id }))
			.expectExact(ShowToast.make({ toast: successToast("Agent disconnected") }))
			.resolve(ShowToast, Component.noop)
			.expect(byProp("item", "title", "Raycast"))
			.toBeAbsent()
	})
})

describe("history", () => {
	test("Back never brings back the created token, nor a request that is not running", () => {
		const initial = Effect.runSync(
			Effect.scoped(
				Effect.map(
					Story.make(AgentsPageNoDeps, { nowMs }),
					(s) =>
						s.resolve(
							FetchAgentGrants,
							M.SucceededFetchGrants({ grants: [raycast], mcpUrl: "m" }),
						).model,
				),
			),
		)
		const model = {
			...initial,
			isCreating: true,
			createdToken: { name: "Laptop", token: "hzl_secret" },
			revoking: raycast.id,
		}
		expect(restoreAgents(model)).toMatchObject({ createdToken: null, isCreating: false, revoking: null })
	})
})
