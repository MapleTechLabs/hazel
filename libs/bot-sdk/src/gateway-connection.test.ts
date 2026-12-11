/** The gateway connection against a fake gateway server behind the global `WebSocket`. */
import type { BotGatewayServerFrame } from "@hazel/domain"
import type { BotId } from "@hazel/schema"
import { Effect, Fiber, Ref } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { GatewayCloseCode, type GatewayCursor, runGatewayLoop } from "./gateway-connection"

/** Every socket the client opened, and the codes it closed them with. */
const opened: Array<FakeGateway> = []

/** A gateway that says HELLO, answers IDENTIFY with READY and one DISPATCH batch. */
class FakeGateway extends EventTarget {
	readyState = 1
	binaryType = "blob"
	readonly closes: Array<number | undefined> = []
	constructor(readonly url: string) {
		super()
		opened.push(this)
		setTimeout(() => this.reply({ op: "HELLO", heartbeatIntervalMs: 60_000 }), 10)
	}
	send(data: string) {
		const frame: { readonly op: string } = JSON.parse(data)
		if (frame.op !== "IDENTIFY") return
		this.reply({ op: "READY", sessionId: "s1", resumed: false, resumeOffset: "0" })
		this.reply({ op: "DISPATCH", sessionId: "s1", events: [], nextOffset: "1" })
	}
	close(code?: number) {
		this.closes.push(code)
		if (this.readyState === 3) return
		this.readyState = 3
		this.dispatchEvent(Object.assign(new Event("close"), { code: code ?? 1000, reason: "" }))
	}
	private reply(frame: BotGatewayServerFrame) {
		setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) })), 0)
	}
}

afterEach(() => {
	vi.unstubAllGlobals()
	opened.length = 0
})

describe("runGatewayLoop", () => {
	it("closes the connection when a batch handler throws, instead of stalling on it", async () => {
		vi.stubGlobal("WebSocket", FakeGateway)
		const program = Effect.gen(function* () {
			const cursor = yield* Ref.make<GatewayCursor>({ resumeOffset: "0", sessionId: null })
			const loop = yield* Effect.forkChild(
				Effect.scoped(
					runGatewayLoop({
						gatewayUrl: "https://gateway.example",
						botToken: "token",
						// SAFETY: a test id; the loop only logs it.
						botId: "bot-1" as BotId,
						defaultResumeOffset: "0",
						cursor,
						processBatch: () => Effect.die(new Error("handler threw")),
						saveOffset: () => Effect.void,
						onReady: () => Effect.void,
						resetSession: Effect.void,
					}),
				),
			)
			yield* Effect.promise(() =>
				vi.waitFor(() => expect(opened[0]?.closes).toContain(GatewayCloseCode.DispatchFailed), {
					timeout: 2_000,
				}),
			)
			yield* Fiber.interrupt(loop)
			return yield* Ref.get(cursor)
		})
		const cursor = await Effect.runPromise(program)
		// Not acknowledged: the batch is replayed on the next connection.
		expect(cursor.resumeOffset).toBe("0")
	})
})
