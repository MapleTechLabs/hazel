import { Effect } from "effect"
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { hazelAppStyles, hazelAppThemes, hazelAppTokens, hazelStyles } from "../src/style/hazel.ts"
import { DEFAULT_THEME_CUSTOMIZATION, themeOverrides } from "../src/theme.ts"
import { generateCss, type GenerateCssOptions } from "@mapletechlabs/tessera/css"
import { generateSwift, type GenerateSwiftOptions } from "@mapletechlabs/tessera/swift"
import { generateSwiftRegistry, hazelUI } from "./swift-vocabulary.ts"

/**
 * `bun run --cwd packages/ui ui:generate`: writes `src/style/generated/tokens.css`, HazelUI's
 * `Theme/TesseraTheme.generated.swift`, and HazelUI's `Primitives/Registry.generated.swift` from
 * `hazelAppTokens`, `hazelAppThemes`, `hazelStyles`, and `hazelAppStyles`. `--check` writes nothing
 * and exits 1 when any output is stale.
 */

const generatedDir = resolve(import.meta.dirname, "../src/style/generated")
const vocabularyCssPath = resolve(import.meta.dirname, "../src/style/vocabulary.css")

const themes = [
	hazelAppThemes.dense,
	hazelAppThemes.dark,
	hazelAppThemes.light,
	hazelAppThemes.media,
] as const

export const cssOptions: GenerateCssOptions = {
	tokens: hazelAppTokens,
	themes,
	styles: [hazelStyles, hazelAppStyles],
}

export const swiftOptions: GenerateSwiftOptions = {
	tokens: hazelAppTokens,
	themes,
	overrides: themeOverrides(DEFAULT_THEME_CUSTOMIZATION),
	namespace: "TesseraTheme",
}

export const outputs = Effect.gen(function* () {
	const generatedCss = yield* generateCss(cssOptions)
	const vocabularyCss = readFileSync(vocabularyCssPath, "utf8")
	const css = `${generatedCss}\n\n${vocabularyCss}`
	const swift = yield* generateSwift(swiftOptions)
	return [
		{ path: resolve(generatedDir, "tokens.css"), content: css },
		// HazelUI's generated Swift outputs: the theme its primitives read, and the tag-to-view registry.
		{ path: resolve(hazelUI, "Theme/TesseraTheme.generated.swift"), content: swift },
		{ path: resolve(hazelUI, "Primitives/Registry.generated.swift"), content: generateSwiftRegistry() },
	] as const
})

const read = (path: string) => {
	try {
		return readFileSync(path, "utf8")
	} catch {
		return undefined
	}
}

/** The generated files whose content on disk differs from what the sources produce now. */
export const staleOutputs = outputs.pipe(
	Effect.map((list) =>
		list.filter((output) => read(output.path) !== output.content).map((output) => output.path),
	),
)

if (import.meta.main) {
	if (process.argv.includes("--check")) {
		const stale = Effect.runSync(staleOutputs)
		for (const path of stale) console.error(`stale: ${path}`)
		process.exit(stale.length === 0 ? 0 : 1)
	}
	const generated = Effect.runSync(outputs)
	for (const output of generated) writeFileSync(output.path, output.content)
	console.log(generated.map((output) => output.path).join("\n"))
}
