/**
 * `hz:typingIndicator` (lane A5): three bouncing dots and who is typing (`page/chat/banners.ts`). A
 * polite live region that is always there, so screen readers announce who starts typing.
 */
import { loop } from "../../motion.ts"
import { definePrimitive, part } from "../define.ts"
import { ensureStyles, text } from "./shared.ts"

/** "Ada is typing...", "Ada and Grace are typing...", "Ada and 2 others are typing...". */
export const typingText = (names: ReadonlyArray<string>): string =>
	names.length === 0
		? ""
		: names.length === 1
			? `${names[0]} is typing...`
			: names.length === 2
				? `${names[0]} and ${names[1]} are typing...`
				: `${names[0]} and ${names.length - 1} others are typing...`

export const primitive = definePrimitive("typingIndicator", ({ document, outer, self }) => {
	ensureStyles(document)
	const node = outer("div")
	node.setAttribute("aria-live", "polite")
	// Built once: dots rebuilt whenever the typers change would start their bounce over.
	const dots = part(document, "span", "dots")
	dots.setAttribute("aria-hidden", "true")
	for (let index = 0; index < 3; index++) {
		const dot = part(document, "span", "dot")
		loop(dot, true)
		dots.append(dot)
	}
	const label = text(document, "span", "label", "")
	dots.hidden = true
	label.hidden = true
	node.append(dots, label)
	const draw = (names: ReadonlyArray<string>) => {
		const none = names.length === 0
		dots.hidden = none
		label.hidden = none
		label.textContent = typingText(names)
	}
	return self(node, (name, value) => {
		if (name !== "names") return
		draw(Array.isArray(value) ? value.filter((each) => typeof each === "string") : [])
	})
})
