/**
 * Who is in a channel's voice call (`voice_participants`), for the page fixtures that show the
 * sidebar's call rows (`pages/sidebar-call*.ts`).
 */
import type { FixtureServer } from "./fixture-socket"
import { orgId, userRows } from "./snapshot"

const NOW = Date.parse("2026-11-26T15:00:00Z")
const MINUTE = 60 * 1000

/** A person in `channelId`'s call, by index in the fixture's people (0 is Ada, the user). */
export interface SeededCaller {
	readonly person: number
	readonly provider: "livekit" | "realtimekit"
}

/** `callers` in `channelId`'s call, joined a minute apart in the order given. */
export const seedCall = (server: FixtureServer, channelId: string, callers: ReadonlyArray<SeededCaller>) =>
	server.write(
		"org",
		orgId,
		"voice_participants",
		callers.map(({ person, provider }, index) => ({
			id: `0000000f-0000-4000-8000-${channelId.slice(-4)}${String(person + 1).padStart(8, "0")}`,
			channelId,
			userId: userRows[person]?.id,
			provider,
			joinedAt: new Date(NOW - (callers.length - index) * MINUTE).toISOString(),
		})),
	)
