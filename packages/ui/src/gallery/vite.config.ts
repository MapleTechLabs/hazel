import { realpathSync } from "node:fs"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type { InlineConfig, Plugin } from "vite"

/**
 * The gallery's dev server, with the app's Tailwind, fonts and images resolved from
 * `apps/web-foldkit`, so `@hazel/ui` declares none of them as a dependency.
 */
const webFoldkit = resolve(import.meta.dirname, "../../../../apps/web-foldkit")
const fromWeb = createRequire(resolve(webFoldkit, "package.json"))
const packageDir = (name: string) => realpathSync(resolve(webFoldkit, "node_modules", name))

const tailwind: () => Array<Plugin> = (await import(pathToFileURL(fromWeb.resolve("@tailwindcss/vite")).href))
	.default

export const galleryConfig = (): InlineConfig => ({
	root: import.meta.dirname,
	configFile: false,
	logLevel: "warn",
	plugins: [tailwind()],
	resolve: {
		alias: [
			{ find: "~", replacement: resolve(webFoldkit, "src/core") },
			{ find: "@fontsource/inter", replacement: packageDir("@fontsource/inter") },
		],
	},
	define: { __APP_VERSION__: JSON.stringify("gallery") },
	// The app's own images (`/images/...`), as kit specimens reference them.
	publicDir: resolve(webFoldkit, "public"),
	// One address family: on `localhost` a parallel run on [::1] shadows this one's 127.0.0.1 port.
	server: {
		host: "127.0.0.1",
		port: 3190,
		strictPort: false,
		fs: { allow: [resolve(import.meta.dirname, "../../../..")] },
	},
	build: {
		rollupOptions: {
			input: {
				index: resolve(import.meta.dirname, "index.html"),
				kit: resolve(import.meta.dirname, "kit.html"),
				hazel: resolve(import.meta.dirname, "hazel.html"),
				primitives: resolve(import.meta.dirname, "primitives.html"),
				fixtures: resolve(import.meta.dirname, "fixtures.html"),
				motionKit: resolve(import.meta.dirname, "motion-kit.html"),
				motionHazel: resolve(import.meta.dirname, "motion-hazel.html"),
			},
		},
	},
})

export default galleryConfig()
