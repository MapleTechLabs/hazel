import { Effect, Stream } from "effect"
import { describe, expect, it, vi } from "vitest"
import { enableAutostart, disableAutostart, isAutostartEnabled } from "./autostart"
import { installStream, Message } from "./updates"

const { check, autostart } = vi.hoisted(() => ({ check: vi.fn(), autostart: vi.fn() }))
vi.mock("./tauri", () => ({ getTauriUpdater: () => ({ check }), getTauriAutostart: autostart }))

describe("desktop plugin outcomes", () => {
	it("reports missing plugins and requires readback after a successful write", async () => {
		await expect(isAutostartEnabled()).rejects.toThrow("unavailable")
		const isEnabled = vi
			.fn()
			.mockResolvedValueOnce(false)
			.mockResolvedValueOnce(true)
			.mockResolvedValueOnce(true)
		autostart.mockReturnValue({ enable: vi.fn(), disable: vi.fn(), isEnabled })
		await expect(enableAutostart()).rejects.toThrow("remained disabled")
		await expect(disableAutostart()).rejects.toThrow("remained enabled")
		await expect(enableAutostart()).resolves.toBe(true)
	})
	it("requires another confirmation when the update changes after consent", async () => {
		const download = vi.fn()
		check.mockResolvedValueOnce({ version: "2.0.0", download })
		const first = await Effect.runPromise(Stream.runHead(installStream("1.1.0")))
		expect(first).toMatchObject({ value: Message.FoundUpdate({ version: "2.0.0", body: null }) })
		expect(download).not.toHaveBeenCalled()
	})
})
