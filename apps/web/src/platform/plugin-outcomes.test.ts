import { Effect, Stream } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { enableAutostart, disableAutostart, isAutostartEnabled } from "./autostart"
import { installStream, Message } from "./updates"

afterEach(() => {
	vi.unstubAllGlobals()
})

describe("desktop plugin outcomes", () => {
	it("reports missing plugins and requires readback after a successful write", async () => {
		await expect(isAutostartEnabled()).rejects.toThrow("unavailable")
		const isEnabled = vi
			.fn()
			.mockResolvedValueOnce(false)
			.mockResolvedValueOnce(true)
			.mockResolvedValueOnce(true)
		vi.stubGlobal("window", {
			__TAURI__: { autostart: { enable: vi.fn(), disable: vi.fn(), isEnabled } },
		})
		await expect(enableAutostart()).rejects.toThrow("remained disabled")
		await expect(disableAutostart()).rejects.toThrow("remained enabled")
		await expect(enableAutostart()).resolves.toBe(true)
	})
	it("requires another confirmation when the update changes after consent", async () => {
		const download = vi.fn()
		const check = vi.fn().mockResolvedValueOnce({ version: "2.0.0", download })
		vi.stubGlobal("window", { __TAURI__: { updater: { check } } })
		const first = await Effect.runPromise(Stream.runHead(installStream("1.1.0")))
		expect(first).toMatchObject({ value: Message.FoundUpdate({ version: "2.0.0", body: null }) })
		expect(download).not.toHaveBeenCalled()
	})
})
