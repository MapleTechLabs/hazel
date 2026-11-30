// Owned by lane A1 (`docs/hazel-ui.md`, "Phase 2: lanes").
import { ensureSheet } from "../list/runtime.ts"
import { mark } from "../../motion.ts"
import { definePrimitive, flag, option } from "../define.ts"

/** `pinned` (`p4-onboarding-sticky-nav`): stays at its scroll area's bottom edge, over the content. */
const css = `
[data-hz="stack"][data-pinned] {
	position: sticky; bottom: 0; z-index: 1;
	padding-bottom: max(var(--hz-space-2), env(safe-area-inset-bottom));
}
`

export const primitive = definePrimitive("stack", ({ document, outer, self }) => {
	ensureSheet(document, "stack", css)
	const node = outer("div")
	let entered = false
	return self(node, (name, value) => {
		if (name === "axis" || name === "density" || name === "align" || name === "inset")
			option(node, name, value)
		else if (name === "wrap") flag(node, "wrap", value)
		else if (name === "regularOnly") flag(node, "regular-only", value)
		else if (name === "compactOnly") flag(node, "compact-only", value)
		else if (name === "pinned") flag(node, "pinned", value)
		// Once: a later render with the flag still on never replays it.
		else if (name === "entering" && value === true && !entered) {
			entered = true
			mark(node, "enter")
		}
	})
})
