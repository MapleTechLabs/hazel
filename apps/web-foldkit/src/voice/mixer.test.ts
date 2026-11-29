// @vitest-environment jsdom
import { afterEach, describe, expect, test } from "vitest"
import { makeMixer } from "./engine"
import type { VoiceEvent, VoiceStart } from "./protocol"

/** A player that records what it is asked, and plays or refuses as the test says. */
interface FakePlayer {
	volume: number
	paused: boolean
	srcObject: unknown
	sinkId: string | null
	plays: number
	play: () => Promise<void>
	pause: () => void
	setSinkId: (sinkId: string) => Promise<void>
}

const start: VoiceStart = {
	muted: false,
	deafened: false,
	inputId: null,
	outputId: null,
	peerVolumes: {},
}

const track = (id: string) => ({ id }) as MediaStreamTrack

/** The mixer over fake players; `allowed` is whether the browser lets them play right now. */
const harness = (from: Partial<VoiceStart> = {}) => {
	const events: Array<VoiceEvent> = []
	const players: Array<FakePlayer> = []
	const state = { allowed: true }
	const createPlayer = () => {
		const player: FakePlayer = {
			volume: 1,
			paused: true,
			srcObject: null,
			sinkId: null,
			plays: 0,
			play: () => {
				player.plays += 1
				if (!state.allowed) return Promise.reject(new DOMException("held", "NotAllowedError"))
				player.paused = false
				return Promise.resolve()
			},
			pause: () => {
				player.paused = true
			},
			setSinkId: (sinkId) => {
				player.sinkId = sinkId
				return Promise.resolve()
			},
		}
		players.push(player)
		// SAFETY: the mixer only uses these members of the element it is given.
		return player as unknown as HTMLAudioElement
	}
	const mixer = makeMixer({ ...start, ...from }, (event) => events.push(event), createPlayer)
	return { mixer, events, players, state }
}

/** Lets the players' `play()` promises settle. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

let close: (() => void) | undefined
afterEach(() => close?.())

describe("the element mixer", () => {
	test("plays each peer through its own element, at its saved volume from the start", async () => {
		const { mixer, players } = harness({ peerVolumes: { grace: 0.4 } })
		close = mixer.close
		mixer.reconcile(
			new Map([
				["ada", track("a1")],
				["grace", track("g1")],
			]),
		)
		await flush()
		expect(players.map((player) => player.volume)).toEqual([1, 0.4])
		expect(players.every((player) => !player.paused)).toBe(true)
	})

	test("a volume and deafen set the elements' volume; undeafen brings each back", () => {
		const { mixer, players } = harness()
		close = mixer.close
		mixer.reconcile(
			new Map([
				["ada", track("a1")],
				["grace", track("g1")],
			]),
		)
		mixer.setVolume("grace", 0.25)
		expect(players[1]?.volume).toBe(0.25)
		mixer.setDeafened(true)
		expect(players.map((player) => player.volume)).toEqual([0, 0])
		mixer.setDeafened(false)
		expect(players.map((player) => player.volume)).toEqual([1, 0.25])
	})

	test("a deafened start plays nobody, and a peer's new track is rewired", () => {
		const { mixer, players } = harness({ deafened: true })
		close = mixer.close
		mixer.reconcile(new Map([["ada", track("a1")]]))
		expect(players[0]?.volume).toBe(0)
		mixer.reconcile(new Map([["ada", track("a2")]]))
		expect(players[0]?.paused).toBe(true)
		expect(players[0]?.srcObject).toBeNull()
		expect(players).toHaveLength(2)
		mixer.reconcile(new Map())
		expect(players[1]?.paused).toBe(true)
	})

	test("sound the browser holds back is said, and the next gesture plays it", async () => {
		const { mixer, events, players, state } = harness()
		close = mixer.close
		state.allowed = false
		mixer.reconcile(new Map([["ada", track("a1")]]))
		await flush()
		expect(events).toEqual([{ _tag: "ChangedPlayback", isBlocked: true }])
		state.allowed = true
		document.dispatchEvent(new Event("pointerup"))
		await flush()
		expect(players[0]?.paused).toBe(false)
		expect(events.at(-1)).toEqual({ _tag: "ChangedPlayback", isBlocked: false })
	})

	test("a chosen speaker goes to every element, the ones to come too", () => {
		const { mixer, players } = harness({ outputId: "out-1" })
		close = mixer.close
		mixer.reconcile(new Map([["ada", track("a1")]]))
		expect(players[0]?.sinkId).toBe("out-1")
		void mixer.setSink("out-2")
		mixer.reconcile(
			new Map([
				["ada", track("a1")],
				["grace", track("g1")],
			]),
		)
		expect(players.map((player) => player.sinkId)).toEqual(["out-2", "out-2"])
	})
})
