/**
 * Document-scoped Tessera WebStyleSheet helper for imperative web extensions (`BrandPanel`,
 * `GifPicker`, `ShortcutRecorder`, `HtmlRender`, `CallVideo`) and root theme scoping.
 */
import { createWebStyleSheet, type WebStyleSheet } from "@mapletechlabs/tessera/style/web"
import type { AnyTheme, Style } from "../style/index.ts"

const sheets = new WeakMap<Document, WebStyleSheet>()

const sheetFor = (doc: Document): WebStyleSheet => {
	let sheet = sheets.get(doc)
	if (!sheet) {
		sheet = createWebStyleSheet(doc)
		sheets.set(doc, sheet)
	}
	return sheet
}

/** Apply a compiled Tessera `Style` to an HTML element using the 12-bucket atomic CSS engine. */
export const applyWebStyle = (node: HTMLElement, style: Style | undefined): void => {
	sheetFor(node.ownerDocument).applyStyle(node, style)
}

/** Apply a scoped Tessera `Theme` (e.g. `createHazelTheme(...)`, `mediaTheme`) to an HTML element. */
export const applyWebTheme = (node: HTMLElement, theme: AnyTheme | undefined): void => {
	sheetFor(node.ownerDocument).applyTheme(node, theme)
}
