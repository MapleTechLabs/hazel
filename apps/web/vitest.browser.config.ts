import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import { playwright } from "@vitest/browser-playwright"
import { defineConfig } from "vitest/config"

/**
 * Tests that need a real browser's contenteditable editing (native Backspace, word deletes,
 * IME), which jsdom does not perform. `bun run test:browser`.
 */
export default defineConfig({
	// The app stylesheet, for layout tests that depend on it (`mention.browser.test.ts`).
	plugins: [tailwindcss()],
	// As in `vite.config.ts`: the local cache's OPFS worker and wasm resolve next to the package.
	// Named, so the real shell's first import (`shell-voice.browser.test.ts`) finds them optimized:
	// one found mid-run reloads the page under the test.
	optimizeDeps: {
		exclude: ["@tanstack/browser-db-sqlite-persistence", "@mapletechlabs/tessera", "@effect/ui"],
		include: [
			"@effect/platform-browser",
			"@yielded/auth",
			"@yielded/auth/OperationHttp",
			"@yielded/auth/WebCrypto",
			"effect/persistence/KeyValueStore",
			"effect/reactivity",
			"tailwind-merge",
			"tailwind-variants",
		],
	},
	resolve: { alias: { "~": resolve(__dirname, "src/core") } },
	// As `vite.config.ts` defines it: the real shell draws it (`shell-voice.browser.test.ts`).
	define: { __APP_VERSION__: JSON.stringify("0.0.0-test") },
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
