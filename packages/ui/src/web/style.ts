/**
 * Document-scoped Tessera WebStyleSheet helper for imperative web extensions (`BrandPanel`,
 * `GifPicker`, `ShortcutRecorder`, `HtmlRender`, `CallVideo`) and root theme scoping.
 *
 * Enforces strict branded styles and themes belonging to `hazel` or `hazelApp` at both
 * compile time and runtime.
 */
import { createWebStyleSheet, type WebStyleSheet } from "@mapletechlabs/tessera/style/web"
import { hazel, hazelApp, type AnyTheme, type BrandedStyle } from "../style/index.ts"

export type HazelBrandedStyle = BrandedStyle<"hazel"> | BrandedStyle<"hazel-app">
export type HazelBrandedTheme = AnyTheme & { readonly "~system": "hazel" | "hazel-app" }

const sheets = new WeakMap<Document, WebStyleSheet>()

const sheetFor = (doc: Document): WebStyleSheet => {
	let sheet = sheets.get(doc)
	if (!sheet) {
		const firstHostBucket = doc.head.querySelector("style[data-ts-bucket]")
		const beforeCount = doc.head.children.length
		sheet = createWebStyleSheet(doc)
		if (firstHostBucket) {
			const appended = Array.from(doc.head.children).slice(beforeCount)
			for (const el of appended) {
				doc.head.insertBefore(el, firstHostBucket)
			}
		}
		sheets.set(doc, sheet)
	}
	return sheet
}

/** Apply a strict branded Hazel `Style` to an HTML element using the 12-bucket atomic CSS engine. */
export const applyWebStyle = (node: HTMLElement, style: HazelBrandedStyle | undefined): void => {
	if (style !== undefined && !hazel.isStyle(style) && !hazelApp.isStyle(style)) {
		hazelApp.assertStyle(style, "applyWebStyle")
	}
	sheetFor(node.ownerDocument).applyStyle(node, style)
}

/** Apply a strict branded Hazel `Theme` (e.g. `createHazelTheme(...)`, `mediaTheme`) to an HTML element. */
export const applyWebTheme = (node: HTMLElement, theme: HazelBrandedTheme | undefined): void => {
	if (theme !== undefined && !hazel.isTheme(theme) && !hazelApp.isTheme(theme)) {
		hazel.assertTheme(theme, "applyWebTheme")
	}
	sheetFor(node.ownerDocument).applyTheme(node, theme)
}
