import { resolve } from "node:path"
import { defineConfig } from "vite"

export default defineConfig({
	root: import.meta.dirname,
	publicDir: false,
	resolve: { alias: { "~": resolve(import.meta.dirname, "../src/core") } },
	define: { __APP_VERSION__: JSON.stringify("0.0.0-test") },
	build: {
		outDir: resolve(import.meta.dirname, "../../desktop/src-tauri/target/popup-smoke"),
		emptyOutDir: true,
	},
})
