/** `set_status`: the user's status emoji and message, and their presence. */
import { Effect } from "effect"
import { userTarget } from "../../../worker/objects/kinds"
import { forward, obj, str, type Tool, toolError } from "../shared"

/** `userPresenceStatus.update`'s payload, as far as `set_status` sets it. */
interface StatusUpdate {
	statusEmoji?: string | null
	customMessage?: string | null
	statusExpiresAt?: Date | null
}

interface StatusResult {
	cleared?: true
	presence?: (typeof PRESENCE)[number]
	emoji?: string | null
	message?: string | null
	expires_at?: string
}

const PRESENCE = ["online", "idle", "dnd", "invisible"] as const
/** Names agents may still use for the statuses: `away` is Idle, `busy` is Do Not Disturb. */
const PRESENCE_ALIASES = [
	["away", "idle"],
	["busy", "dnd"],
] as const satisfies ReadonlyArray<readonly [string, (typeof PRESENCE)[number]]>

export const setStatus: Tool = {
	name: "set_status",
	title: "Set status",
	description:
		'Set the user\'s status: an emoji and message (e.g. 🌴 "Out until Monday"), optionally clearing itself after some minutes, and/or their presence (online, idle, dnd = do not disturb, invisible = appear offline). clear: true removes the emoji and message.',
	scopes: ["messages:write"],
	readOnly: false,
	inputSchema: obj({
		emoji: str("One emoji, e.g. 🌴"),
		message: str("Up to 100 characters"),
		expires_in_minutes: {
			type: "integer",
			minimum: 1,
			maximum: 43200,
			description: "Clear the status after this long",
		},
		presence: {
			type: "string",
			enum: [...PRESENCE],
			description: "online, idle, dnd (do not disturb) or invisible (appear offline)",
		},
		clear: { type: "boolean", description: "Remove the emoji and message" },
	}),
	run: Effect.fn("Mcp.setStatus")(function* (args, ctx) {
		const target = userTarget(ctx.user.id)
		const presence =
			args.presence === undefined
				? undefined
				: (PRESENCE.find((value) => value === args.presence) ??
					PRESENCE_ALIASES.find(([alias]) => alias === args.presence)?.[1] ??
					(yield* toolError("presence must be online, idle, dnd or invisible")))
		if (args.clear === true) {
			yield* forward(target, "userPresenceStatus.clearStatus", {})
			if (presence !== undefined)
				yield* forward(target, "userPresenceStatus.setStatus", {
					status: presence,
					expiresAt: null,
				})
			const cleared: StatusResult = { cleared: true }
			if (presence !== undefined) cleared.presence = presence
			return cleared
		}
		const emoji =
			typeof args.emoji === "string" && args.emoji.trim() !== "" ? args.emoji.trim() : undefined
		const message =
			typeof args.message === "string" && args.message.trim() !== "" ? args.message.trim() : undefined
		if (emoji !== undefined && emoji.length > 32) return yield* toolError("emoji must be one emoji")
		if (message !== undefined && message.length > 100)
			return yield* toolError("message must be at most 100 characters")
		if (emoji === undefined && message === undefined && presence === undefined)
			return yield* toolError("Give an emoji, a message, a presence, or clear: true")
		const minutes =
			typeof args.expires_in_minutes === "number" ? Math.floor(args.expires_in_minutes) : undefined
		const expiresAt =
			minutes === undefined
				? null
				: new Date(Date.now() + Math.min(Math.max(minutes, 1), 43200) * 60_000)
		const custom = emoji !== undefined || message !== undefined
		const update: StatusUpdate = {}
		const result: StatusResult = {}
		if (presence !== undefined) {
			yield* forward(target, "userPresenceStatus.setStatus", {
				status: presence,
				expiresAt: null,
			})
			result.presence = presence
		}
		if (custom) {
			update.statusEmoji = emoji ?? null
			update.customMessage = message ?? null
			update.statusExpiresAt = expiresAt
			result.emoji = emoji ?? null
			result.message = message ?? null
			if (expiresAt !== null) result.expires_at = expiresAt.toISOString()
		}
		if (custom) yield* forward(target, "userPresenceStatus.update", update)
		return result
	}),
}
