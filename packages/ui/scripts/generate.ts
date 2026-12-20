import { Effect } from "effect"
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { hazelAppSystem, hazelStyleProgram, hazelVocabularyEnums } from "../src/style/system.ts"
import { DEFAULT_THEME_CUSTOMIZATION, resolveTheme } from "../src/theme.ts"
import { emitCss } from "./css.ts"
import { emitSwift, type SwiftGenerateOptions } from "./swift.ts"
import { generateSwiftRegistry, hazelUI } from "./swift-vocabulary.ts"

/**
 * `bun run --cwd packages/ui ui:generate`: writes `src/style/generated/{tokens.css,Theme.swift}` from
 * `hazelSheets` (`src/style/system.ts`), and HazelUI's theme and primitive registry. `--check`
 * writes nothing and exits 1 when any output is stale.
 */

const generatedDir = resolve(import.meta.dirname, "../src/style/generated")

export const swiftOptions: SwiftGenerateOptions = {
	namespace: "TesseraTheme",
	vocabularyEnums: hazelVocabularyEnums,
	defaultPalette: resolveTheme(DEFAULT_THEME_CUSTOMIZATION, hazelAppSystem.tokens),
	appleTarget: "compat",
}

export const outputs = Effect.gen(function* () {
	const css = yield* emitCss()
	const swift = yield* emitSwift(swiftOptions)
	return [
		{ path: resolve(generatedDir, "tokens.css"), content: css },
		{ path: resolve(generatedDir, "Theme.swift"), content: swift },
		// HazelUI's own copies: the theme its primitives read, and the tag-to-view registry.
		{ path: resolve(hazelUI, "Theme/TesseraTheme.generated.swift"), content: swift },
		{ path: resolve(hazelUI, "Primitives/Registry.generated.swift"), content: generateSwiftRegistry() },
	] as const
}).pipe(Effect.provide(hazelStyleProgram))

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
