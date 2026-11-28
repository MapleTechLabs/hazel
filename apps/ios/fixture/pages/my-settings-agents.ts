import type { PageFixture } from "../page-fixture"

/** `/hazel/my-settings/agents`: the MCP URL, an OAuth app in use and a personal token never used. */
const fixture: PageFixture = {
	http: {
		"/agent-access/grants": () => ({
			mcpUrl: "https://api.hazel.sh/mcp",
			grants: [
				{
					id: "5a1e0c2b-0000-4000-8000-000000000001",
					kind: "oauth",
					name: "Raycast",
					scopes: ["messages:read", "messages:write"],
					createdAt: "2026-11-10T09:00:00.000Z",
					lastUsedAt: "2026-11-26T13:00:00.000Z",
				},
				{
					id: "5a1e0c2b-0000-4000-8000-000000000002",
					kind: "token",
					name: "Claude Code on my laptop",
					scopes: ["messages:read", "customers:read"],
					createdAt: "2026-11-20T09:00:00.000Z",
					lastUsedAt: null,
				},
			],
		}),
	},
}

export default fixture
