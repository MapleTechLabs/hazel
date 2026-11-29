/**
 * Who is in a channel's voice call (`voice_participants`), for the page fixtures that show the
 * sidebar's call rows (`pages/sidebar-call*.ts`).
 */
import type { FixtureServer } from "./fixture-socket"
import { orgId, userRows } from "./snapshot"

const NOW = Date.parse("2026-11-26T15:00:00Z")
const MINUTE = 60 * 1000

/**
 * `people` in `channelId`'s call, joined a minute apart in the order given: each by index in the
 * fixture's people (0 is Ada, the user).
 */
export const seedCall = (server: FixtureServer, channelId: string, people: ReadonlyArray<number>) =>
	server.write(
		"org",
		orgId,
		"voice_participants",
		people.map((person, index) => ({
			id: `0000000f-0000-4000-8000-${channelId.slice(-4)}${String(person + 1).padStart(8, "0")}`,
			channelId,
			userId: userRows[person]?.id,
			joinedAt: new Date(NOW - (people.length - index) * MINUTE).toISOString(),
		})),
	)
