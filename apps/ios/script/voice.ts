/**
 * The phone's voice call: the web's `voice/VoiceCall.ts` and `announce.ts` for one native session.
 * `JoinVoice` (a channel header's phone button, the sidebar's join) asks `voice.join` for LiveKit's
 * credentials and hands them to the shell (`__native.shell.voice`, `Hazel/Voice/VoiceBridge.swift`),
 * which runs the media and reports each change. While the call is connected this says "here"
 * (`voice.heartbeat`) every `VOICE_HEARTBEAT_MS`, and "gone" (`voice.leave`) when it ends, with one
 * random `clientId` per launch. It feeds the shell's call bar and view (`PhoneCall`) and the channel
 * headers' "In call" (`VoicePresence`).
 *
 * The call outlives every screen. Joining another channel's call replaces this one and keeps the
 * mic and deafen choices.
 */
import { HazelRpc } from "@hazel/client-data"
import { VOICE_HEARTBEAT_MS } from "@hazel/domain/rpc"
import { ChannelId as ChannelIdSchema, type ChannelId } from "@hazel/schema"
import type { VoiceCallGlance } from "@hazel/shared-screens/app/voice"
import { VoicePresence } from "@hazel/shared-screens/app/voice"
import {
	CallAction,
	PhoneCall,
	PhoneCallOutput,
	PhoneCallPeer,
	type PhoneCallState,
} from "@hazel/shared-screens/phone/call"
import { ShellIntent } from "@hazel/shared-screens/phone/PhoneShell"
import { Context, Duration, Effect, Fiber, Layer, Match, Option, Queue, Schema, Stream } from "effect"
import { appShell, type ShellVoice } from "./shell"

/** A peer as the shell reports it: Swift leaves a nil `avatarUrl` out. */
const NativePeer = Schema.Struct({
	...PhoneCallPeer.fields,
	avatarUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
})

/** What the shell reports (`VoiceSession.Snapshot`); a key it leaves out is null. */
const NativeSnapshot = Schema.fromJsonString(
	Schema.Struct({
		phase: Schema.Literals(["connecting", "connected", "reconnecting", "disconnected"]),
		reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
		peers: Schema.Array(NativePeer),
		outputs: Schema.Array(PhoneCallOutput),
		output: Schema.optionalKey(Schema.NullOr(Schema.String)),
		micDenied: Schema.Boolean,
		/** The system's call screen pressed mute: decided here, as the app's own button. */
		ask: Schema.optionalKey(Schema.NullOr(Schema.Literals(["mute", "unmute"]))),
	}),
)
export type NativeSnapshot = typeof NativeSnapshot.Type
const decodeSnapshot = Schema.decodeUnknownOption(NativeSnapshot)

/** The client this launch is in calls on (`voice.heartbeat`): one per launch, never stored. */
export const clientId: string = crypto.randomUUID()

/** What the call tells the user when it ends without being left. */
export const endedToast = (reason: string | null | undefined): string =>
	Match.value(reason ?? "lost").pipe(
		Match.when("failed", () => "Couldn't connect to the call"),
		Match.when("removed", () => "You were removed from the call"),
		Match.orElse(() => "The call ended"),
	)

/** The call's people as they came and went between two snapshots, for the cues. */
export const arrivals = (
	before: ReadonlyArray<PhoneCallPeer>,
	after: ReadonlyArray<PhoneCallPeer>,
): { readonly joined: number; readonly left: number } => {
	const was = new Set(before.filter((peer) => !peer.isSelf).map((peer) => peer.id))
	const now = new Set(after.filter((peer) => !peer.isSelf).map((peer) => peer.id))
	return {
		joined: [...now].filter((id) => !was.has(id)).length,
		left: [...was].filter((id) => !now.has(id)).length,
	}
}

export const glanceOf = (call: PhoneCallState | null): VoiceCallGlance | null =>
	call === null
		? null
		: { channelId: call.channelId, name: call.name, phase: call.phase, people: call.peers.length }

/** A join the host asked for (a call tapped in Recents) before a signed-in shell could take it. */
let waitingJoin: { readonly channelId: ChannelId; readonly name: string } | null = null
let hostJoiner: ((channelId: ChannelId, name: string) => void) | null = null
let hostCanceller: ((channelId: ChannelId) => void) | null = null
const decodeChannelId = Schema.decodeUnknownOption(ChannelIdSchema)

/**
 * The host asks to join `channelId`'s call (`__hazel.joinCall`: a call in the phone's Recents). The
 * signed-in shell joins it as `JoinVoice` does; before it is up, the last ask waits for it.
 */
export const hostJoin = (channelId: string, name: string): void => {
	const id = decodeChannelId(channelId)
	if (Option.isNone(id)) return console.warn("[voice] join for no channel", channelId)
	if (hostJoiner === null) waitingJoin = { channelId: id.value, name }
	else hostJoiner(id.value, name)
}

/**
 * The host drops the join it asked for in `channelId` (`__hazel.cancelJoin`: an answered ring hung
 * up in the system's call screen before the call was joined): still waiting, it never runs; under
 * way, the call is left.
 */
export const hostCancel = (channelId: string): void => {
	const id = decodeChannelId(channelId)
	if (Option.isNone(id)) return
	if (waitingJoin?.channelId === id.value) waitingJoin = null
	hostCanceller?.(id.value)
}

export interface VoiceHostDeps {
	/** Shows the shell's intent (a toast, the call's full view). */
	readonly intend: (intent: ShellIntent) => void
	/** The notification sounds' volume now, 0 when they are off (the cues follow them, as the web's). */
	readonly cueVolume: () => number
	/**
	 * The synced channel `channelId` names, with its workspace's name: what names the call in the
	 * system's call screen and Recents (CallKit), where it stands without the app around it.
	 */
	readonly channelOf?: (channelId: ChannelId) => CallChannel | undefined
}

/** A channel as the call's names need it. */
export interface CallChannel {
	readonly type: string
	readonly name: string
	readonly organizationName: string | undefined
}

const isNamedChannel = (channel: CallChannel | undefined): channel is CallChannel =>
	(channel?.type === "public" || channel?.type === "private") && channel.name.trim() !== ""

/**
 * The call's name in the app: a channel's own name. A call tapped in Recents hands back the
 * system's name (or `Call`), so a known channel is named from its data, not from what came in.
 */
export const appCallName = (name: string, channel: CallChannel | undefined): string =>
	isNamedChannel(channel) ? channel.name.trim() : name

/**
 * The call's name outside the app: a channel as `#general · Acme`; a DM or a thread keeps its
 * own name (a DM is a person, not a place).
 */
export const systemCallName = (name: string, channel: CallChannel | undefined): string => {
	if (!isNamedChannel(channel)) return name
	const title = `#${channel.name.trim()}`
	const org = channel.organizationName?.trim() ?? ""
	return org === "" ? title : `${title} · ${org}`
}

/**
 * The phone's call: its state, the shell's `PhoneCall` and the headers' `VoicePresence`, and
 * `join` for `JoinVoice`. Built once per signed-in shell, on its RPC client.
 */
export const makePhoneVoice = (deps: VoiceHostDeps) =>
	Effect.map(Effect.context<HazelRpc>(), (context) => {
		const run = Effect.runForkWith(context)
		const rpc = Context.get(context, HazelRpc)
		let current: PhoneCallState | null = null
		/** Bumped on every join, so answers and snapshots of a replaced call are dropped. */
		let session = 0
		let heartbeat: Fiber.Fiber<unknown, unknown> | null = null
		/** Kept across calls, as the web keeps them. */
		let isMuted = false
		let isDeafened = false
		const listeners = new Set<(call: PhoneCallState | null) => void>()

		const native = (): ShellVoice | undefined => appShell().voice
		const toast = (title: string, intent: "info" | "error" = "info") =>
			deps.intend(ShellIntent.Toast({ toast: { intent, title, description: null } }))
		const cue = (name: "joined" | "left" | "peerJoined" | "peerLeft") =>
			native()?.cue(name, deps.cueVolume())

		const set = (next: PhoneCallState | null) => {
			current = next
			for (const listener of listeners) listener(next)
		}

		/** "Here" now and every beat; a beat that did not land is made up by the next one. */
		const startHeartbeat = (channelId: ChannelId) => {
			heartbeat = run(
				rpc("voice.heartbeat", { channelId, clientId }).pipe(
					Effect.catch((error) => Effect.logWarning("voice.heartbeat failed", error)),
					Effect.andThen(Effect.sleep(Duration.millis(VOICE_HEARTBEAT_MS))),
					Effect.forever,
				),
			)
		}

		/** The call is over here: the beats stop and the server hears "gone" (not waited for). */
		const stopHeartbeat = (channelId: ChannelId) => {
			if (heartbeat === null) return
			const beating = heartbeat
			heartbeat = null
			run(
				Effect.andThen(
					Fiber.interrupt(beating),
					rpc("voice.leave", { channelId, clientId }).pipe(
						// A goodbye that did not land is made up by the server's expiry.
						Effect.catch((error) => Effect.logWarning("voice.leave failed", error)),
					),
				),
			)
		}

		/** The call is over here; `then` is what the call becomes (null, or a join that replaces it). */
		const end = (then: PhoneCallState | null = null) => {
			const call = current
			if (call === null) return
			session++
			stopHeartbeat(call.channelId)
			set(then)
		}

		/** Hangs up; a join that replaces the call passes its own state, so no "no call" is seen between. */
		const leave = (then: PhoneCallState | null = null) => {
			if (current === null) return
			native()?.disconnect()
			if (current.phase !== "Joining") cue("left")
			end(then)
		}

		const received = (forSession: number, json: string) => {
			if (forSession !== session || current === null) return
			const decoded = decodeSnapshot(json)
			if (Option.isNone(decoded)) return console.warn("[voice] snapshot not read", json)
			const snapshot = decoded.value
			const peers = snapshot.peers.map((peer) => ({ ...peer, avatarUrl: peer.avatarUrl ?? null }))
			// The channel synced after the join (a cold start's Recents tap): its own name now.
			const named = appCallName(current.name, deps.channelOf?.(current.channelId))
			const call = named === current.name ? current : { ...current, name: named }
			if (snapshot.ask !== undefined && snapshot.ask !== null) {
				return Effect.runSync(control(CallAction.Mute({ muted: snapshot.ask === "mute" })))
			}
			if (snapshot.phase === "disconnected") {
				// A leave asked for here has already ended it.
				if (snapshot.reason === "left") return
				// Hung up in the system's call screen: a leave, said by the user.
				if (snapshot.reason === "ended") {
					if (call.phase !== "Joining") cue("left")
					return end()
				}
				toast(endedToast(snapshot.reason), snapshot.reason === "failed" ? "error" : "info")
				if (call.phase !== "Joining") cue("left")
				return end()
			}
			const phase = Match.value(snapshot.phase).pipe(
				Match.when("connecting", () => "Joining" as const),
				Match.when("connected", () => "Connected" as const),
				Match.when("reconnecting", () => "Reconnecting" as const),
				Match.exhaustive,
			)
			if (phase === "Connected" && call.phase === "Joining") {
				cue("joined")
				startHeartbeat(call.channelId)
			} else if (call.phase !== "Joining") {
				const { joined, left } = arrivals(call.peers, peers)
				if (joined > 0) cue("peerJoined")
				else if (left > 0) cue("peerLeft")
			}
			set({
				...call,
				phase,
				peers,
				outputs: snapshot.outputs,
				output: snapshot.output ?? null,
				isMicDenied: snapshot.micDenied,
			})
		}

		const join = (channelId: ChannelId, name: string): Effect.Effect<void> =>
			Effect.suspend(() => {
				const voice = native()
				if (voice === undefined) {
					toast("Voice calling is not on this device")
					return Effect.void
				}
				// The call the user is already in: its full view.
				if (current?.channelId === channelId) {
					deps.intend(ShellIntent.ShowCall())
					return Effect.void
				}
				const joining: PhoneCallState = {
					channelId,
					name,
					phase: "Joining",
					peers: [],
					isMuted,
					isDeafened,
					outputs: [],
					output: null,
					isMicDenied: false,
				}
				// A call already running goes straight to this one: the shell never sees "no call"
				// between them, which would close the view this join opens.
				leave(joining)
				const mine = ++session
				set(joining)
				deps.intend(ShellIntent.ShowCall())
				return rpc("voice.join", { channelId }).pipe(
					Effect.flatMap((credentials) =>
						Effect.sync(() => {
							if (mine !== session) return
							// Read again now: a Recents tap on a cold start asks before the channel syncs.
							const channel = deps.channelOf?.(channelId)
							const named = appCallName(name, channel)
							if (current !== null && current.name !== named) set({ ...current, name: named })
							voice.connect(
								credentials.url,
								credentials.token,
								channelId,
								systemCallName(named, channel),
								isMuted,
								isDeafened,
								(json) => received(mine, json),
							)
						}),
					),
					Effect.catch((error) =>
						Effect.sync(() => {
							if (mine !== session) return
							const title = Match.value(error._tag).pipe(
								Match.when(
									"VoiceNotConfiguredError",
									() => "Calls are not set up on this server",
								),
								Match.when("UnauthorizedError", () => "You can't join this call"),
								Match.orElse(() => "Couldn't join the call"),
							)
							toast(title, "error")
							// No session started; a ring answered in the system's call screen ends there.
							voice.disconnect()
							end()
						}),
					),
					// Answered from the shell's own fiber: the press that asked returns at once.
					(effect) => Effect.asVoid(Effect.sync(() => run(effect))),
				)
			})

		const control = (action: CallAction): Effect.Effect<void> =>
			Effect.sync(() => {
				const call = current
				if (call === null) return
				const voice = native()
				Match.valueTags(action, {
					// Unmuting while deafened brings both back, as the web's mic button does.
					Mute: ({ muted }) => {
						isMuted = muted
						voice?.setMuted(muted)
						if (!muted && isDeafened) {
							isDeafened = false
							voice?.setDeafened(false)
						}
						set({ ...call, isMuted, isDeafened })
					},
					Deafen: ({ deafened }) => {
						isDeafened = deafened
						voice?.setDeafened(deafened)
						set({ ...call, isDeafened: deafened })
					},
					Output: ({ id }) => voice?.setOutput(id),
					Leave: () => leave(),
				})
			})

		const changes: Stream.Stream<PhoneCallState | null> = Stream.callback<PhoneCallState | null>(
			(queue) =>
				Effect.acquireRelease(
					Effect.sync(() => {
						const listener = (next: PhoneCallState | null) => void Queue.offerUnsafe(queue, next)
						listeners.add(listener)
						listener(current)
						return listener
					}),
					(listener) => Effect.sync(() => listeners.delete(listener)),
				),
		)

		// At once: the call is `current` before the host's next word (a cancel); `join` forks its RPC.
		hostJoiner = (channelId, name) =>
			Effect.runSync(join(channelId, appCallName(name, deps.channelOf?.(channelId))))
		hostCanceller = (channelId) => {
			if (current?.channelId === channelId) leave()
		}
		if (waitingJoin !== null) {
			const { channelId, name } = waitingJoin
			waitingJoin = null
			hostJoiner(channelId, name)
		}

		return {
			join,
			layer: Layer.mergeAll(
				Layer.succeed(PhoneCall, PhoneCall.of({ call: changes, control })),
				Layer.succeed(VoicePresence, VoicePresence.of({ call: Stream.map(changes, glanceOf) })),
			),
		}
	})
