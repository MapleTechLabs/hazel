import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { holdUntilSettled, type SettleClock } from "./engine"

/** An audio context whose clock runs with the fake timers only while it is `running`. */
const makeClock = (state: AudioContextState) => {
	let current: AudioContextState = state
	let time = 0
	let lastTick = Date.now()
	const listeners = new Set<() => void>()
	const advance = () => {
		const now = Date.now()
		if (current === "running") time += (now - lastTick) / 1000
		lastTick = now
	}
	const clock: SettleClock = {
		get state() {
			return current
		},
		get currentTime() {
			advance()
			return time
		},
		addEventListener: (_type, listener) => void listeners.add(listener),
		removeEventListener: (_type, listener) => void listeners.delete(listener),
	}
	const setState = (next: AudioContextState) => {
		advance()
		current = next
		for (const listener of [...listeners]) listener()
	}
	return { clock, setState, listeners }
}

describe("holdUntilSettled", () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	test("a running context lets the peer through once its gain had 400 ms", () => {
		const { clock, listeners } = makeClock("running")
		const source = { enabled: true }
		holdUntilSettled(clock, source)
		expect(source.enabled).toBe(false)
		vi.advanceTimersByTime(300)
		expect(source.enabled).toBe(false)
		vi.advanceTimersByTime(200)
		expect(source.enabled).toBe(true)
		expect(listeners.size).toBe(0)
	})

	test("a suspended context holds the peer back however long, then counts from the resume", () => {
		const { clock, setState } = makeClock("suspended")
		const source = { enabled: true }
		holdUntilSettled(clock, source)
		vi.advanceTimersByTime(5_000)
		expect(source.enabled).toBe(false)
		setState("running")
		vi.advanceTimersByTime(300)
		expect(source.enabled).toBe(false)
		vi.advanceTimersByTime(200)
		expect(source.enabled).toBe(true)
	})

	test("a suspend during the wait stops it: the rest is counted after the resume", () => {
		const { clock, setState } = makeClock("running")
		const source = { enabled: true }
		holdUntilSettled(clock, source)
		vi.advanceTimersByTime(200)
		setState("suspended")
		// Wall time passes, the context's clock does not: the peer stays silent.
		vi.advanceTimersByTime(2_000)
		expect(source.enabled).toBe(false)
		setState("running")
		vi.advanceTimersByTime(150)
		expect(source.enabled).toBe(false)
		vi.advanceTimersByTime(100)
		expect(source.enabled).toBe(true)
	})
})
