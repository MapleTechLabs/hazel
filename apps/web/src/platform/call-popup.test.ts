import { Effect, Stream } from "effect"
import { expect, it, vi } from "vitest"

const shell = vi.hoisted(() => ({
	invoke: vi.fn(),
	listen: vi.fn(),
}))
vi.mock("./desktop", () => ({ isDesktop: true }))
vi.mock("./tauri", () => ({ getTauriCore: () => shell, getTauriEvent: () => shell }))
import { callPopupActions } from "./call-popup"

const content = { caller: "Test", subtitle: "Call", avatarUrl: null }
const first = () =>
	Effect.runPromise(callPopupActions(content).pipe(Stream.runHead, Effect.timeout("400 millis")))
it("signals fallback and removes the listener on refused creation", async () => {
	const dispose = vi.fn()
	shell.listen.mockResolvedValue(dispose)
	shell.invoke.mockRejectedValue(new Error("refused"))
	expect(await first()).toMatchObject({ value: "fallback" })
	expect(dispose).toHaveBeenCalledOnce()
})
it("rejects a stale action while the replacement listener is active", async () => {
	let send: (event: { payload: unknown }) => void
	shell.listen.mockImplementation(async (_, handler) => {
		send = handler
		return () => {}
	})
	shell.invoke.mockImplementation(async (op, args) => {
		if (op === "call_popup_open") {
			for (const payload of [
				"decline",
				{ token: "previous", action: "decline" },
				{ token: args.token, action: "accept" },
			])
				send({ payload })
		}
	})
	expect(await first()).toMatchObject({ value: "accept" })
})

it("refuses a failed listener without opening a window", async () => {
	shell.invoke.mockClear()
	shell.listen.mockRejectedValueOnce(new Error("plugin unavailable"))
	expect(await first()).toMatchObject({ value: "fallback" })
	expect(shell.invoke).not.toHaveBeenCalled()
})
it("restores the card if the visible window is destroyed", async () => {
	let send: (event: { payload: unknown }) => void
	const dispose = vi.fn()
	shell.listen.mockImplementation(async (_, handler) => {
		send = handler
		return dispose
	})
	shell.invoke.mockImplementation(async (op, args) => {
		if (op === "call_popup_open")
			for (const action of ["ready", "fallback", "accept"])
				send({ payload: { action, token: args.token } })
	})
	expect(
		Array.from(
			await Effect.runPromise(
				callPopupActions(content).pipe(
					Stream.take(2),
					Stream.runCollect,
					Effect.timeout("500 millis"),
				),
			),
		),
	).toEqual(["ready", "fallback"])
	expect(dispose).toHaveBeenCalledOnce()
})
