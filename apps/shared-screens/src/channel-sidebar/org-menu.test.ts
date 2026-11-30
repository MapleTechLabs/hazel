import { describe, expect, it } from "vitest"
import { orgMenuHrefOf, orgMenuOf } from "./ChannelSidebar"

describe("workspace menu", () => {
	it("checks the shown workspace, then lists them all, the people and the settings", () => {
		const groups = orgMenuOf(
			[
				{ id: "a", name: "Hazel" },
				{ id: "b", name: "Maple" },
			],
			"a",
		)
		expect(groups[0]?.title).toBe("Workspaces")
		expect(groups[0]?.entries.map((entry) => [entry.id, entry.checked])).toEqual([
			["org:a", true],
			["org:b", false],
			["all-workspaces", undefined],
		])
		expect(groups.slice(1).flatMap((group) => group.entries.map((entry) => entry.id))).toEqual([
			"members",
			"invite-people",
			"groups",
			"org-settings",
		])
	})

	it("opens each entry's page, and none for a workspace", () => {
		expect(orgMenuHrefOf("members", "hazel")).toBe("/hazel")
		expect(orgMenuHrefOf("all-workspaces", "hazel")).not.toBeNull()
		expect(orgMenuHrefOf("invite-people", "hazel")).toContain("/hazel/")
		expect(orgMenuHrefOf("org:a", "hazel")).toBeNull()
	})
})
