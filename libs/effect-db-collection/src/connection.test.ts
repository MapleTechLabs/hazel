import { Effect, Exit, Fiber } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SyncConnection, type SyncConnectionOptions } from "./connection"
import {
	SyncConnectionClosedError,
	SyncSourceForbiddenError,
	SyncSourceNotFoundError,
	TxIdTimeoutError,
} from "./errors"
import { makeTestSyncRuntime, type TestSyncRuntime } from "./testing/clock"
import { fakeSockets } from "./testing/fake-websocket"

let clock: TestSyncRuntime

const setup = (overrides: Partial<SyncConnectionOptions> = {}) => {
	const sockets = fakeSockets()
	let tokenCount = 0
	const getToken = vi.fn(async () => `token-${++tokenCount}`)
	const invalidateToken = vi.fn()
	const connection = new SyncConnection({
		kind: "org",
		id: "a",
		baseUrl: "https://sync.test",
		getToken,
		invalidateToken,
		WebSocket: sockets.WebSocket,
		backoff: { initialDelayMs: 1000, maxDelayMs: 30_000, multiplier: 2, jitter: false },
		heartbeatIntervalMs: 25_000,
		runtime: clock.runtime,
		...overrides,
	})
	connection.start()
	return { sockets, connection, getToken, invalidateToken }
}

/** Lets the token read resolve and the socket get created. */
const flush = () => clock.flush()
const advance = (ms: number) => clock.advance(ms)

beforeEach(() => {
	clock = makeTestSyncRuntime()
})

describe("SyncConnection", () => {
	it("opens the source URL with the token subprotocol and says Hello from scratch", async () => {
		const { sockets, connection } = setup()
		await flush()
		const socket = sockets.latest("/sync/org/a")!
		expect(socket.url).toBe("wss://sync.test/sync/org/a")
		expect(socket.protocols).toEqual(["hazel.v1", "token-1"])
		socket.open()
		expect(socket.sent).toEqual([{ _tag: "Hello", since: null, paging: true }])
		expect(connection.status.state).toBe("connecting")
		socket.snapshot(7, {})
		expect(connection.status.state).toBe("ready")
		expect(connection.lastSeq).toBe(7)
	})

	it("reconnects with exponential backoff and resumes after the last seq", async () => {
		const { sockets, connection } = setup()
		await flush()
		sockets.latest("/sync/org/a")!.snapshot(3, {})

		sockets.latest("/sync/org/a")!.serverClose(1006)
		expect(connection.status).toMatchObject({ state: "error", terminal: false, retryInMs: 1000 })
		await advance(999)
		expect(sockets.count("/sync/org/a")).toBe(1)
		await advance(1)
		expect(sockets.count("/sync/org/a")).toBe(2)

		// Fails again before opening: the delay doubles.
		sockets.latest("/sync/org/a")!.serverClose(1006)
		expect(connection.status).toMatchObject({ state: "error", retryInMs: 2000 })
		await advance(2000)
		const socket = sockets.latest("/sync/org/a")!
		expect(sockets.count("/sync/org/a")).toBe(3)
		socket.open()
		expect(socket.sent[0]).toEqual({ _tag: "Hello", since: 3, paging: true })

		// A `Ready` resets the backoff.
		socket.receive({ _tag: "Commit", seq: 4 })
		socket.receive({ _tag: "Ready" })
		socket.serverClose(1006)
		expect(connection.status).toMatchObject({ retryInMs: 1000 })
	})

	it("caps the backoff delay", async () => {
		const { sockets, connection } = setup({
			backoff: { initialDelayMs: 1000, maxDelayMs: 4000, multiplier: 2, jitter: false },
		})
		for (let i = 0; i < 5; i++) {
			await flush()
			sockets.latest("/sync/org/a")!.serverClose(1006)
			const status = connection.status
			if (status.state !== "error") throw new Error("expected error")
			await advance(status.retryInMs ?? 0)
		}
		expect(connection.status).toMatchObject({ state: "connecting" })
		sockets.latest("/sync/org/a")!.serverClose(1006)
		expect(connection.status).toMatchObject({ retryInMs: 4000 })
	})

	it("reconnects at once with a fresh token on 4001", async () => {
		const { sockets, invalidateToken } = setup()
		await flush()
		sockets.latest("/sync/org/a")!.snapshot(1, {})
		sockets.latest("/sync/org/a")!.serverClose(4001)
		expect(invalidateToken).toHaveBeenCalledWith("token-1")
		await flush()
		const socket = sockets.latest("/sync/org/a")!
		expect(sockets.count("/sync/org/a")).toBe(2)
		expect(socket.protocols).toEqual(["hazel.v1", "token-2"])
		socket.open()
		expect(socket.sent[0]).toEqual({ _tag: "Hello", since: 1, paging: true })
	})

	it("refreshes the token in band before the socket expires", async () => {
		const { sockets, connection, invalidateToken } = setup({ heartbeatIntervalMs: 10_000_000 })
		await flush()
		const socket = sockets.latest("/sync/org/a")!
		socket.open()
		socket.commit(1, {}, true)
		socket.receive({ _tag: "Ready", expiresInMs: 300_000 })

		// 30s before expiry: `Reauth` with the next token, on the same socket.
		await advance(269_999)
		expect(socket.sent.map((frame) => frame._tag)).toEqual(["Hello"])
		await advance(1)
		expect(socket.sent.at(-1)).toEqual({ _tag: "Reauth", token: "token-2" })
		expect(sockets.count("/sync/org/a")).toBe(1)

		// The source moved the expiry: the next refresh follows it.
		socket.receive({ _tag: "Reauthed", expiresInMs: 300_000 })
		await advance(270_000)
		expect(socket.sent.at(-1)).toEqual({ _tag: "Reauth", token: "token-3" })

		// A refused refresh closes with 4001: the rejected token is dropped and the socket reopens.
		socket.serverClose(4001)
		expect(invalidateToken).toHaveBeenCalledWith("token-3")
		await flush()
		expect(sockets.count("/sync/org/a")).toBe(2)
		expect(connection.status.state).toBe("connecting")
	})

	it("exchanges again when the cached token is the socket's own, and skips sockets that never expire", async () => {
		let cached = "token-1"
		const getToken = vi.fn(async () => cached)
		const invalidateToken = vi.fn(() => {
			cached = "token-2"
		})
		const { sockets } = setup({ getToken, invalidateToken, heartbeatIntervalMs: 10_000_000 })
		await flush()
		const socket = sockets.latest("/sync/org/a")!
		socket.open()
		socket.commit(1, {}, true)
		socket.receive({ _tag: "Ready", expiresInMs: 60_000 })
		await advance(30_000)
		expect(invalidateToken).toHaveBeenCalledWith("token-1")
		expect(socket.sent.at(-1)).toEqual({ _tag: "Reauth", token: "token-2" })

		// `Ready` without an expiry (a session credential, or an older source): no refresh.
		const other = setup({ heartbeatIntervalMs: 10_000_000 })
		await flush()
		other.sockets.latest("/sync/org/a")!.snapshot(1, {})
		await advance(10_000_000)
		expect(other.sockets.latest("/sync/org/a")!.sent.map((frame) => frame._tag)).not.toContain("Reauth")
	})

	it("backs off when a fresh token is rejected again", async () => {
		const { sockets, connection } = setup()
		await flush()
		sockets.latest("/sync/org/a")!.serverClose(4001)
		await flush()
		sockets.latest("/sync/org/a")!.serverClose(4001)
		expect(connection.status).toMatchObject({ state: "error", terminal: false })
		await flush()
		expect(sockets.count("/sync/org/a")).toBe(2)
	})

	it("stops for good on 4003 and fails pending waits", async () => {
		const { sockets, connection } = setup()
		await flush()
		const waiting = connection.awaitSeq(10, 60_000)
		sockets.latest("/sync/org/a")!.serverClose(4003, "not a member")
		await expect(waiting).rejects.toBeInstanceOf(SyncSourceForbiddenError)
		expect(connection.status).toMatchObject({ state: "error", terminal: true })
		expect(connection.isSettled).toBe(true)
		await advance(120_000)
		expect(sockets.count("/sync/org/a")).toBe(1)
	})

	it("stops on 4004", async () => {
		const { sockets, connection } = setup()
		await flush()
		sockets.latest("/sync/org/a")!.serverClose(4004)
		expect(connection.error?._tag).toBe("SyncSourceNotFoundError")
	})

	it("retries while the token is unavailable or there is no session", async () => {
		const results: Array<string | null> = ["unavailable", null, "t"]
		const { sockets, connection } = setup({ getToken: async () => results.shift() ?? "t" })
		await flush()
		expect(connection.status).toMatchObject({ state: "error" })
		if (connection.status.state === "error")
			expect(connection.status.error._tag).toBe("SyncConnectionError")
		await advance(1000)
		await advance(2000)
		expect(sockets.count("/sync/org/a")).toBe(1)
		expect(sockets.latest("/sync/org/a")!.protocols).toEqual(["hazel.v1", "t"])
	})

	it("pings and treats a missing pong as a dead socket", async () => {
		const { sockets, connection } = setup()
		await flush()
		const socket = sockets.latest("/sync/org/a")!
		socket.snapshot(1, {})
		await advance(25_000)
		expect(socket.sent.at(-1)).toEqual({ _tag: "Ping" })
		socket.receive({ _tag: "Pong" })
		await advance(25_000)
		expect(socket.isClosed).toBe(false)
		// No answer to this ping.
		await advance(25_000)
		expect(socket.isClosed).toBe(true)
		expect(connection.status).toMatchObject({ state: "error" })
		await advance(1000)
		expect(sockets.count("/sync/org/a")).toBe(2)
	})

	it("verify pings at once and reopens a socket that does not answer in time", async () => {
		const { sockets, connection } = setup()
		await flush()
		const socket = sockets.latest("/sync/org/a")!
		socket.snapshot(1, {})
		// Answered: the socket stays.
		connection.verify(5_000)
		expect(socket.sent.at(-1)).toEqual({ _tag: "Ping" })
		socket.receive({ _tag: "Pong" })
		await advance(5_000)
		expect(socket.isClosed).toBe(false)
		// Not answered (the app was suspended and the socket died): reopened well before the heartbeat.
		connection.verify(5_000)
		await advance(5_000)
		expect(socket.isClosed).toBe(true)
		expect(connection.status).toMatchObject({ state: "error" })
		await advance(1000)
		expect(sockets.count("/sync/org/a")).toBe(2)
	})

	it("a heartbeat tick inside verify's window does not expire the verification Ping", async () => {
		const { sockets, connection } = setup()
		await flush()
		const socket = sockets.latest("/sync/org/a")!
		socket.snapshot(1, {})
		// One second before the heartbeat would tick, the app comes back.
		await advance(24_000)
		connection.verify(5_000)
		await advance(2_000)
		expect(socket.isClosed).toBe(false)
		socket.receive({ _tag: "Pong" })
		// The heartbeat restarted at verify: its next Ping is a whole interval later, and is judged a
		// whole interval after that, not by verify's timer.
		await advance(23_000)
		expect(socket.sent.at(-1)).toEqual({ _tag: "Ping" })
		await advance(5_000)
		expect(socket.isClosed).toBe(false)
	})

	it("a verification answered once lets a later activation check again", async () => {
		const { sockets, connection } = setup()
		await flush()
		const socket = sockets.latest("/sync/org/a")!
		socket.snapshot(1, {})
		connection.verify(5_000)
		socket.receive({ _tag: "Pong" })
		await advance(1_000)
		const sent = socket.sent.length
		connection.verify(5_000)
		expect(socket.sent.length).toBe(sent + 1)
		await advance(5_000)
		expect(socket.isClosed).toBe(true)
	})

	it("verify retries a failed connection at once", async () => {
		const { sockets, connection } = setup()
		await flush()
		sockets.latest("/sync/org/a")!.serverClose(1006, "gone")
		await flush()
		expect(connection.status).toMatchObject({ state: "error" })
		connection.verify()
		await flush()
		expect(sockets.count("/sync/org/a")).toBe(2)
	})

	it("awaitSeq resolves on a Commit at or past the seq, across resets", async () => {
		const { sockets, connection } = setup()
		await flush()
		const socket = sockets.latest("/sync/org/a")!
		socket.snapshot(2, {})
		await expect(connection.awaitSeq(2, 1000)).resolves.toBeUndefined()

		let resolved = false
		void connection.awaitSeq(5, 10_000).then(() => {
			resolved = true
		})
		socket.commit(4, {})
		await flush()
		expect(resolved).toBe(false)
		// A reset (retention passed `since`) does not break the wait.
		socket.receive({ _tag: "Begin", reset: true })
		socket.receive({ _tag: "Commit", seq: 6 })
		await flush()
		expect(resolved).toBe(true)
	})

	it("awaitSeq times out with TxIdTimeoutError", async () => {
		const { sockets, connection } = setup()
		await flush()
		sockets.latest("/sync/org/a")!.snapshot(1, {})
		const waiting = connection.awaitSeq(9, 5000)
		const assertion = expect(waiting).rejects.toMatchObject({
			_tag: "TxIdTimeoutError",
			txid: "org:a:9",
			timeout: 5000,
		})
		await advance(5000)
		await assertion
		await expect(waiting.catch((e) => e)).resolves.toBeInstanceOf(TxIdTimeoutError)
	})

	it("buffers a run until Commit and drops a run cut off by a disconnect", async () => {
		const { sockets, connection } = setup()
		const runs: Array<unknown> = []
		connection.subscribeRuns((run) => runs.push(run))
		await flush()
		const socket = sockets.latest("/sync/org/a")!
		socket.open()
		socket.receive({ _tag: "Begin", reset: true })
		socket.receive({ _tag: "Rows", table: "channels", upserts: [{ id: "c1" }], deletes: [] })
		expect(runs).toHaveLength(0)
		socket.serverClose(1006)
		await advance(1000)
		const next = sockets.latest("/sync/org/a")!
		next.open()
		expect(next.sent[0]).toEqual({ _tag: "Hello", since: null, paging: true })
		next.snapshot(3, { channels: [{ id: "c1" }] })
		expect(runs).toHaveLength(1)
		expect(runs[0]).toMatchObject({ source: "org:a", reset: true, seq: 3 })
	})

	it("moves through one phase at a time: Idle, AwaitingToken, Open, Backoff, Open, Refused, Released", async () => {
		const sockets = fakeSockets()
		let releaseToken: (token: string) => void = () => {}
		const connection = new SyncConnection({
			kind: "org",
			id: "a",
			baseUrl: "https://sync.test",
			getToken: () => new Promise((resolve) => void (releaseToken = resolve)),
			WebSocket: sockets.WebSocket,
			backoff: { initialDelayMs: 1000, maxDelayMs: 30_000, multiplier: 2, jitter: false },
			runtime: clock.runtime,
		})
		expect(connection.phaseTag).toBe("Idle")
		connection.start()
		expect(connection.phaseTag).toBe("AwaitingToken")
		releaseToken("t1")
		await flush()
		expect(connection.phaseTag).toBe("Open")
		sockets.latest("/sync/org/a")!.serverClose(1006)
		expect(connection.phaseTag).toBe("Backoff")
		await advance(1000)
		releaseToken("t2")
		await flush()
		expect(connection.phaseTag).toBe("Open")
		sockets.latest("/sync/org/a")!.serverClose(4003)
		expect(connection.phaseTag).toBe("Refused")
		connection.close()
		expect(connection.phaseTag).toBe("Released")
	})

	it("backs off and asks again when a token read never settles", async () => {
		const sockets = fakeSockets()
		const reads: Array<(token: string) => void> = []
		const connection = new SyncConnection({
			kind: "org",
			id: "a",
			baseUrl: "https://sync.test",
			getToken: () => new Promise((resolve) => void reads.push(resolve)),
			WebSocket: sockets.WebSocket,
			backoff: { initialDelayMs: 1000, maxDelayMs: 30_000, multiplier: 2, jitter: false },
			tokenTimeoutMs: 15_000,
			runtime: clock.runtime,
		})
		connection.start()
		expect(connection.phaseTag).toBe("AwaitingToken")
		await advance(15_000)
		expect(connection.phaseTag).toBe("Backoff")
		expect(connection.status).toMatchObject({ state: "error", terminal: false })
		await advance(1000)
		expect(reads).toHaveLength(2)
		// The hung read answering late changes nothing; the fresh one opens the socket.
		reads[0]!("late")
		await flush()
		expect(sockets.count("/sync/org/a")).toBe(0)
		reads[1]!("fresh")
		await flush()
		expect(sockets.count("/sync/org/a")).toBe(1)
		connection.close()
	})

	it("drops a token read the connection moved on from (resync while awaiting it)", async () => {
		const sockets = fakeSockets()
		const reads: Array<(token: string) => void> = []
		const connection = new SyncConnection({
			kind: "org",
			id: "a",
			baseUrl: "https://sync.test",
			getToken: () => new Promise((resolve) => void reads.push(resolve)),
			WebSocket: sockets.WebSocket,
			runtime: clock.runtime,
		})
		connection.start()
		connection.resync()
		expect(reads).toHaveLength(2)
		reads[0]!("stale")
		await flush()
		expect(sockets.count("/sync/org/a")).toBe(0)
		reads[1]!("fresh")
		await flush()
		expect(sockets.count("/sync/org/a")).toBe(1)
		expect(sockets.latest("/sync/org/a")!.protocols).toEqual(["hazel.v1", "fresh"])
	})

	it("tells refused from released: a refusal keeps its error and can be asked again, a release cannot", async () => {
		const { sockets, connection } = setup()
		await flush()
		sockets.latest("/sync/org/a")!.serverClose(4004)
		expect(connection.phaseTag).toBe("Refused")
		await expect(connection.awaitSeq(3, 1000)).rejects.toBeInstanceOf(SyncSourceNotFoundError)

		// Asked again in place: it reopens.
		connection.reask()
		await flush()
		expect(sockets.count("/sync/org/a")).toBe(2)
		expect(connection.error).toBeUndefined()
		sockets.latest("/sync/org/a")!.snapshot(1, {})
		expect(connection.status.state).toBe("ready")

		// Released: nothing reopens it, and waits fail as closed, not refused.
		connection.close()
		expect(connection.phaseTag).toBe("Released")
		expect(connection.status.state).toBe("closed")
		connection.reask()
		connection.retryNow()
		connection.resync()
		connection.start()
		await advance(60_000)
		expect(sockets.count("/sync/org/a")).toBe(2)
		await expect(connection.awaitSeq(9, 1000)).rejects.toBeInstanceOf(SyncConnectionClosedError)
	})

	it("closing a refused connection keeps its terminal status and error", async () => {
		const { sockets, connection } = setup()
		await flush()
		sockets.latest("/sync/org/a")!.serverClose(4003)
		connection.close()
		expect(connection.phaseTag).toBe("Released")
		expect(connection.status).toMatchObject({ state: "error", terminal: true })
		expect(connection.error).toBeInstanceOf(SyncSourceForbiddenError)
		expect(connection.isSettled).toBe(true)
		await expect(connection.whenDelivered()).resolves.toBeInstanceOf(SyncSourceForbiddenError)
	})

	it("retryNow skips only a backoff wait", async () => {
		const { sockets, connection } = setup()
		await flush()
		sockets.latest("/sync/org/a")!.open()
		connection.retryNow()
		await flush()
		expect(sockets.count("/sync/org/a")).toBe(1)
		sockets.latest("/sync/org/a")!.serverClose(1006)
		connection.retryNow()
		await flush()
		expect(sockets.count("/sync/org/a")).toBe(2)
		// The skipped backoff timer does not open a third socket.
		await advance(5000)
		expect(sockets.count("/sync/org/a")).toBe(2)
	})
	it("jitters each backoff delay over 50-150% of its step, never past the cap", async () => {
		const { sockets, connection } = setup({
			backoff: { initialDelayMs: 1000, maxDelayMs: 6000, multiplier: 2, jitter: true },
		})
		const delays: Array<number> = []
		for (let i = 0; i < 6; i++) {
			await flush()
			sockets.latest("/sync/org/a")!.serverClose(1006)
			const status = connection.status
			if (status.state !== "error") throw new Error("expected error")
			delays.push(status.retryInMs ?? -1)
			await advance(status.retryInMs ?? 0)
		}
		const steps = [1000, 2000, 4000, 6000, 6000, 6000]
		delays.forEach((delay, i) => {
			expect(delay).toBeGreaterThanOrEqual(steps[i]! * 0.5)
			expect(delay).toBeLessThanOrEqual(Math.min(steps[i]! * 1.5, 6000))
		})
		expect(sockets.count("/sync/org/a")).toBe(7)
	})

	it("resumes after a drop from the last committed seq, not the cut-off run", async () => {
		const { sockets, connection } = setup()
		await flush()
		const first = sockets.latest("/sync/org/a")!
		first.snapshot(5, {})
		first.receive({ _tag: "Begin", reset: false })
		first.receive({ _tag: "Rows", table: "channels", upserts: [{ id: "c1" }], deletes: [] })
		first.serverClose(1006)
		await advance(1000)
		const second = sockets.latest("/sync/org/a")!
		second.open()
		expect(second.sent[0]).toEqual({ _tag: "Hello", since: 5, paging: true })
		second.commit(6, {})
		second.receive({ _tag: "Ready" })
		expect(connection.status.state).toBe("ready")
		expect(connection.lastSeq).toBe(6)
	})

	it("close fails every pending wait with SyncConnectionClosedError and drops it", async () => {
		const { sockets, connection } = setup()
		await flush()
		sockets.latest("/sync/org/a")!.snapshot(1, {})
		const first = connection.awaitSeq(4, 60_000)
		const second = connection.awaitSeq(9, 60_000)
		expect(connection.pendingWaits).toBe(2)
		connection.close()
		await expect(first).rejects.toBeInstanceOf(SyncConnectionClosedError)
		await expect(second).rejects.toBeInstanceOf(SyncConnectionClosedError)
		expect(connection.pendingWaits).toBe(0)
	})

	it("an interrupted wait is dropped, and its timeout never fires", async () => {
		const { sockets, connection } = setup()
		await flush()
		sockets.latest("/sync/org/a")!.snapshot(1, {})
		const fiber = clock.runtime.fork(connection.awaitSeqEffect(5, 5000))
		expect(connection.pendingWaits).toBe(1)
		await clock.runtime.promise(Fiber.interrupt(fiber))
		expect(connection.pendingWaits).toBe(0)
		await advance(10_000)
		const exit = await clock.runtime.promise(Fiber.await(fiber))
		expect(Exit.hasInterrupts(exit)).toBe(true)
		// A later wait for the same seq still resolves.
		const waiting = clock.runtime.promise(connection.awaitSeqEffect(5, 5000).pipe(Effect.as("done")))
		sockets.latest("/sync/org/a")!.commit(5, {})
		await expect(waiting).resolves.toBe("done")
	})

	it("closing interrupts every timer: no reconnect, ping or token read after it", async () => {
		const { sockets, connection, getToken } = setup()
		await flush()
		sockets.latest("/sync/org/a")!.serverClose(1006)
		expect(connection.phaseTag).toBe("Backoff")
		connection.close()
		await advance(600_000)
		expect(sockets.count("/sync/org/a")).toBe(1)
		expect(getToken).toHaveBeenCalledTimes(1)
	})
})
