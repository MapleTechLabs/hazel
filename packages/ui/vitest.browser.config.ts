import { playwright } from "@vitest/browser-playwright"
import { defineConfig } from "vitest/config"

/** Tests that need a real browser's contenteditable editing, which happy-dom does not perform. */
export default defineConfig({
	// Exercise the sources selected by the current Bun patch, including on a warm Vite cache.
	optimizeDeps: { exclude: ["@mapletechlabs/tessera", "@effect/ui"] },
	test: {
		include: ["src/**/*.browser.test.ts"],
		browser: {
			enabled: true,
			headless: true,
			provider: playwright(),
			instances: [{ browser: "chromium" }],
		},
	},
})
