import { definePrimitive, option } from "../define.ts"
import { ensureSheet } from "../list/runtime.ts"

// `hint` (`frame-hint`, `create-channel-hint.ts`): a 14px muted icon, a 20px close button with a 14px
// glyph (28px with 12px from `sm`), and its small key cap only where keys are (`hidden lg:inline-flex`).
const H = '[data-ts="frame"][data-surface="hint"]'
const css = `
${H} [data-ts="icon"] { width: var(--ts-space-3-5); height: var(--ts-space-3-5); color: var(--ts-color-muted-fg); }
${H} [data-ts="button"][data-icon-only] {
	width: var(--ts-space-5); height: var(--ts-space-5); min-width: 0; min-height: 0; padding: 0; flex-shrink: 0;
}
${H} [data-ts="button"][data-icon-only] > [data-ts-part="icon"] { width: var(--ts-space-3-5); height: var(--ts-space-3-5); }
@media (width >= 48rem) {
	${H} [data-ts="button"][data-icon-only] { width: var(--ts-space-7); height: var(--ts-space-7); }
	${H} [data-ts="button"][data-icon-only] > [data-ts-part="icon"] { width: var(--ts-space-3); height: var(--ts-space-3); }
}
/* Its key cap is the kit's \`sm\` (\`h-4.5 min-w-4.5 px-1 text-3xs\`). */
${H} [data-ts="text"][data-role="kbd"] {
	min-height: var(--ts-space-4-5); min-width: var(--ts-space-4-5); padding-inline: var(--ts-space-1);
	font-size: var(--ts-text-size-micro); line-height: calc(4 / 3);
}
@media (width < 64rem) { ${H} [data-ts="text"][data-role="kbd"] { display: none; } }
/* The footer (slots compile first) closes the frame under a hairline, its parts at either end. */
[data-ts="frame"] > [data-ts-slot="footer"] {
	order: 1; justify-content: space-between; border-top: 1px solid var(--ts-color-border);
}
[data-ts="frame"] > [data-ts-slot="footer"]:empty { display: none; }
`

export const primitive = definePrimitive("frame", ({ document, outer, self }) => {
	ensureSheet(document, "frame", css)
	const node = outer("div")
	return self(node, (name, value) => {
		if (name === "surface") option(node, "surface", value)
	})
})
