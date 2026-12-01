/**
 * Real voice calls against the fixture (`scripts/fixture-backend.ts --voice`): `voice.join` mints a
 * LiveKit token for the channel's room with the keys in the environment (`LIVEKIT_URL`,
 * `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, as the api's own), and the heartbeats list the caller
 * in the channel's `voice_participants`, so the sidebar shows them, until `voice.leave`.
 */
import { createHmac } from "node:crypto"
import type { FixtureServer } from "./fixture-socket"
import { orgId } from "./snapshot"

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url")

/** An HS256 LiveKit access token for `identity` in `room`, valid for six hours. */
export const liveKitToken = (options: {
	readonly key: string
	readonly secret: string
	readonly room: string
	readonly identity: string
	readonly name: string
	readonly avatarUrl: string | null
}): string => {
	const now = Math.floor(Date.now() / 1000)
	const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))
	const claims = base64url(
		JSON.stringify({
			iss: options.key,
			sub: options.identity,
			name: options.name,
			metadata: JSON.stringify({ avatarUrl: options.avatarUrl }),
			nbf: now,
			exp: now + 6 * 60 * 60,
			video: {
				room: options.room,
				roomJoin: true,
				canPublish: true,
				canSubscribe: true,
				canPublishData: true,
			},
		}),
	)
	const signature = createHmac("sha256", options.secret).update(`${header}.${claims}`).digest("base64url")
	return `${header}.${claims}.${signature}`
}

/** The room a channel's call is in (`fixture-<channel id>`; the api's own name is the channel). */
export const roomOf = (channelId: string) => `fixture-${channelId}`

/** The `voice.*` answers for `user`, or a message saying which key is missing. */
export const voiceRpcs = (
	server: FixtureServer,
	user: { readonly id: string; readonly name: string; readonly avatarUrl: string | null },
	env: Record<string, string | undefined> = process.env,
) => {
	const url = env.LIVEKIT_URL
	const key = env.LIVEKIT_API_KEY
	const secret = env.LIVEKIT_API_SECRET
	if (url === undefined || key === undefined || secret === undefined)
		throw new Error("--voice needs LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET")
	const rowId = (channelId: string) => `0000000f-0000-4000-8000-${channelId.slice(-4)}00000001`
	/** The calls the user is listed in, by channel: the first heartbeat lists them, a leave drops them. */
	const listed = new Set<string>()
	return {
		"voice.join": (payload: Record<string, unknown>) => {
			const channelId = String(payload.channelId)
			const room = roomOf(channelId)
			console.log(`[voice] join ${room}`)
			return {
				url,
				roomName: room,
				token: liveKitToken({ key, secret, room, identity: user.id, ...user }),
			}
		},
		"voice.heartbeat": (payload: Record<string, unknown>) => {
			const channelId = String(payload.channelId)
			console.log(`[voice] heartbeat ${channelId} client ${String(payload.clientId)}`)
			if (listed.has(channelId)) return null
			listed.add(channelId)
			server.write("org", orgId, "voice_participants", [
				{ id: rowId(channelId), channelId, userId: user.id, joinedAt: new Date().toISOString() },
			])
			return null
		},
		"voice.leave": (payload: Record<string, unknown>) => {
			const channelId = String(payload.channelId)
			console.log(`[voice] leave ${channelId} client ${String(payload.clientId)}`)
			if (listed.delete(channelId))
				server.write("org", orgId, "voice_participants", [], [rowId(channelId)])
			return null
		},
	}
}
