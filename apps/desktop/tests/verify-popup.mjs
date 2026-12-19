import { strict as assert } from "node:assert"
import { createRequire } from "node:module"
import { setTimeout as delay } from "node:timers/promises"
const { chromium } = createRequire(new URL("../../../packages/ui/package.json", import.meta.url))(
	"playwright",
)

// A debug-only, isolated shell bundle with no customer credentials. CEF exposes
// newly created windows as separate targets on the next CDP connection.
const port = Number(process.env.HAZEL_DEVTOOLS_PORT)
assert.ok(Number.isInteger(port) && port > 0)
const endpoint = "http://127.0.0.1:" + port
async function inShell(run) {
	const browser = await chromium.connectOverCDP(endpoint, { timeout: 5000 })
	try {
		const pages = browser.contexts().flatMap((c) => c.pages())
		const main = pages.find((page) => page.url() === "http://tauri.localhost/")
		assert.ok(main, "missing packaged main window")
		main.setDefaultTimeout(5000)
		await run(
			main,
			pages.find((page) => page.url().endsWith("/call-popup.html")),
		)
	} finally {
		await browser.close()
	}
}
// CEF lists the URL during cold startup before the renderer can accept a CDP session.
let ready = false
const bootDeadline = Date.now() + 30_000
while (Date.now() < bootDeadline) {
	if (
		await fetch(endpoint + "/json/list", { signal: AbortSignal.timeout(1000) }).then(
			async (r) =>
				r.ok &&
				(await r.json()).some(
					(target) =>
						target.url === "http://tauri.localhost/" && target.title === "Shell listeners ready",
				),
			() => false,
		)
	) {
		ready = true
		break
	}
	await delay(100)
}
if (!ready) {
	const targets = await fetch(endpoint + "/json/list", { signal: AbortSignal.timeout(1000) }).then((r) =>
		r.json(),
	)
	console.error(
		"Cold startup targets",
		targets.map(({ title, url }) => ({ title, url })),
	)
	await inShell(async (main) => {
		const errors = []
		main.on("pageerror", (error) => errors.push(error.message))
		main.on("requestfailed", (request) => errors.push(request.url() + " " + request.failure()?.errorText))
		await main.reload({ waitUntil: "load" })
		console.error("Renderer startup diagnostics", await main.title(), errors)
	})
}
assert.ok(ready, "packaged renderer never installed listeners")
const expectOutput = (page, text) => page.locator("output").filter({ hasText: text }).waitFor()

await inShell(async (main, popup) => {
	assert.equal(popup, undefined)
	await main.reload()
	await expectOutput(main, "installed")
	await main.getByRole("button", { name: "Refuse" }).click()
	await expectOutput(main, "installed fallback")
	await main.getByRole("button", { name: "Accept" }).click()
	await expectOutput(main, "fallback joined")
	await main.getByRole("button", { name: "Ring" }).click()
	await expectOutput(main, "joined ready")
	await main.getByRole("button", { name: "Accept" }).waitFor({ state: "hidden" })
})

let expired
await inShell(async (main, popup) => {
	assert.ok(popup)
	expired = await popup.evaluate(
		async () => (await window.__TAURI__.core.invoke("call_popup_content")).token,
	)
	assert.equal(typeof expired, "string")
	await main.evaluate((token) => window.__TAURI__.core.invoke("call_popup_close", { token }), expired)
	await expectOutput(main, "joined ready fallback")
	await main.getByRole("button", { name: "Accept" }).click()
	await expectOutput(main, "ready fallback joined")
	await main.getByRole("button", { name: "Ring" }).click()
	await expectOutput(main, "ready fallback joined ready")
	await main.getByRole("button", { name: "Accept" }).waitFor({ state: "hidden" })
})

await inShell(async (main, popup) => {
	assert.ok(popup)
	assert.equal(await popup.title(), "Test caller is calling")
	await main.evaluate(
		(token) => window.__TAURI__.event.emitTo("main", "call-popup:action", { token, action: "decline" }),
		expired,
	)
	const button = popup.getByRole("button", { name: "Accept" })
	assert.ok(await button.isVisible())
	await button.click({ timeout: 4000 }).catch((error) => {
		if (!popup.isClosed()) throw error
	})
	await expectOutput(main, "ready accept joined")
})

await inShell(async (main, popup) => {
	assert.equal(popup, undefined)
	assert.equal(
		(await main.locator("output").textContent()).trim(),
		"installed\nfallback\njoined\nready\nfallback\njoined\nready\naccept\njoined",
	)
	await main.bringToFront()
	await main.keyboard.press("Meta+Alt+n")
	await main.keyboard.press("Meta+Alt+i")
	await main.keyboard.press("Meta+Alt+y")
	await expectOutput(main, "channel.create")
	const observed = (await main.locator("output").textContent()).trim().split("\n")
	assert.deepEqual(observed.slice(8), ["joined", "channel.create"])
	assert.equal(
		observed.some((item) => item.startsWith("menu-")),
		false,
	)
	console.log(
		"Refusal, inline answer, visible replacement, stale rejection, native answer, teardown and remapped keys passed",
	)
})
