import { ProviderPage } from "@hazel/shared-screens/app/provider-page"
import { AppRequest } from "@hazel/shared-screens/app/requests"
import { Effect, Fiber, Stream } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { events } from "../root/bus"
import { appRequests } from "../root/commands"

/** Where a provider's consent page opens: the desktop app's system browser, or the web app's own tab. */

afterEach(() => vi.unstubAllGlobals())

const desktop = (openUrl: ((url: string) => Promise<void>) | undefined) =>
	vi.stubGlobal("window", {
		__TAURI_INTERNALS__: {},
		__TAURI__: openUrl === undefined ? {} : { opener: { openUrl } },
	})

/** Opens `href` as the pages do; answers how it opened, and what the shell was asked for. */
const open = (href: string) =>
	Effect.gen(function* () {
		const asked: Array<unknown> = []
		const shell = yield* Effect.forkChild(
			Stream.runForEach(events, (event) => Effect.sync(() => void asked.push(event))),
		)
		yield* Effect.sleep("5 millis")
		const page = yield* ProviderPage
		const opened = yield* page.open(href)
		yield* Effect.sleep("5 millis")
		yield* Fiber.interrupt(shell)
		return { opened, asked }
	}).pipe(Effect.provide(appRequests), Effect.runPromise)

describe("a provider's page", () => {
	it("opens in the system browser from the desktop app, whose window stays", async () => {
		const openUrl = vi.fn(async () => {})
		desktop(openUrl)
		for (const href of [
			"https://linear.app/oauth/authorize?client_id=1&state=%7B%22id%22%3A%22a%22%7D",
			"http://localhost:3003/authorize",
			"http://127.0.0.1:3003/authorize",
			"http://[::1]:3003/authorize",
		]) {
			expect(await open(href)).toEqual({ opened: "Browser", asked: [] })
			expect(openUrl).toHaveBeenLastCalledWith(href)
		}
	})

	it("opens in place in the web app", async () => {
		vi.stubGlobal("window", {})
		const href = "https://linear.app/oauth/authorize"
		expect(await open(href)).toEqual({
			opened: "Here",
			asked: [{ _tag: "AppRequest", request: AppRequest.Leave({ href }) }],
		})
	})

	it.each([
		"http://linear.app/oauth",
		"http://localhost.example.com/",
		"http://localhost@example.com/",
		"file:///etc/hosts",
		"javascript:alert(1)",
		"mailto:ada@example.com",
		"hazel://settings",
		"/acme/settings",
		"",
	])("hands the system browser https addresses and localhost only: %s", async (href) => {
		const openUrl = vi.fn(async () => {})
		desktop(openUrl)
		expect(await open(href)).toEqual({ opened: "Failed", asked: [] })
		expect(openUrl).not.toHaveBeenCalled()
	})

	it("says when the browser did not open", async () => {
		const failed = { opened: "Failed", asked: [] }
		desktop(() => Promise.reject(new Error("no browser")))
		expect(await open("https://linear.app/oauth")).toEqual(failed)
		desktop(undefined)
		expect(await open("https://linear.app/oauth")).toEqual(failed)
	})
})
