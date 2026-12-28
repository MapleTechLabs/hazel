import { Context, Effect, Layer, type Scope } from "effect"
import type { IconName } from "../vocabulary/options.ts"

export type IconArtwork = Partial<Record<IconName, string>>

const EMPTY_SVG = '<svg viewBox="0 0 18 18" aria-hidden="true"></svg>'

export interface WebIconsService {
	readonly svg: (name: string) => string
	readonly glyph: (container: HTMLElement, name: string | undefined) => void
	readonly has: (name: string) => boolean
	readonly names: () => ReadonlyArray<string>
}

export const makeWebIcons = (artwork: IconArtwork = {}): WebIconsService => {
	const map = new Map<string, string>()
	for (const [name, markup] of Object.entries(artwork)) {
		if (markup !== undefined) map.set(name, markup)
	}
	const svg = (name: string) => map.get(name) ?? EMPTY_SVG
	const glyph = (container: HTMLElement, name: string | undefined) => {
		container.innerHTML = name === undefined ? "" : svg(name)
		const drawn = container.firstElementChild
		if (!(drawn instanceof SVGElement)) return
		drawn.style.display = "block"
		drawn.style.width = "100%"
		drawn.style.height = "100%"
	}
	return {
		svg,
		glyph,
		has: (name) => map.has(name),
		names: () => [...map.keys()],
	}
}

const emptyIcons = makeWebIcons()

/** Effect service reference for trusted, build-time icon SVGs. Defaults to an empty set. */
export const WebIcons = Context.Reference<WebIconsService>("@mapletechlabs/tessera/WebIcons", {
	defaultValue: () => emptyIcons,
})

const byDocument = new WeakMap<Document, WebIconsService>()
const activeStack: WebIconsService[] = []

/** Bind `icons` to the active scope (and optionally a `Document`), cleaning up automatically on scope close. */
export const bindWebIcons = (
	icons: WebIconsService,
	document?: Document,
): Effect.Effect<void, never, Scope.Scope> =>
	Effect.acquireRelease(
		Effect.sync(() => {
			activeStack.push(icons)
			const doc =
				document ?? (typeof globalThis.document !== "undefined" ? globalThis.document : undefined)
			const previous = doc ? byDocument.get(doc) : undefined
			if (doc) byDocument.set(doc, icons)
			return { doc, previous }
		}),
		({ doc, previous }) =>
			Effect.sync(() => {
				const idx = activeStack.lastIndexOf(icons)
				if (idx >= 0) activeStack.splice(idx, 1)
				if (doc) {
					if (previous === undefined) byDocument.delete(doc)
					else byDocument.set(doc, previous)
				}
			}),
	).pipe(Effect.asVoid)

/** Scoped layer providing `WebIcons` in `Context` and binding it for DOM primitives until scope close. */
export const webIconsLayer = (
	artwork: IconArtwork,
	options?: { readonly document?: Document },
): Layer.Layer<never> =>
	Layer.effect(
		WebIcons,
		Effect.gen(function* () {
			const service = makeWebIcons(artwork)
			yield* bindWebIcons(service, options?.document)
			return service
		}),
	)

const currentIcons = (document?: Document | null): WebIconsService => {
	if (document) {
		const found = byDocument.get(document)
		if (found) return found
	}
	return activeStack[activeStack.length - 1] ?? emptyIcons
}

/** An icon's SVG from the active scoped `WebIcons` service; unknown names draw an empty 18pt box. */
export const svg = (name: string, document?: Document | null) => currentIcons(document).svg(name)

/** Draws icon `name` filling `container` from its document's scoped `WebIcons` service; undefined clears it. */
export const glyph = (container: HTMLElement, name: string | undefined) => {
	currentIcons(container.ownerDocument).glyph(container, name)
}
