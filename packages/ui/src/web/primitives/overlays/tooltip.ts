/**
 * `ts:tooltip` on the web: its children are the trigger; `label` shows above it after a
 * hover delay, at once on keyboard focus, and hides on leave, blur, a press or Escape. The trigger's
 * control is described by it (`aria-describedby`). Only one shows per document, as the app's
 * tooltip host keeps one (`apps/web/src/chat/tooltip-host.ts`). For a moment after one hides
 * the document is warm: the next shows at once and without its entrance, so sweeping a toolbar reads
 * each label as it goes. In a gallery frame it shows.
 */
import { tabbables } from "../../focus/focusable.ts"
import { measureNode } from "@mapletechlabs/tessera/web/focus/measure"
import { applyPlacement } from "../../focus/position.ts"
import {
	hidePanel,
	installOverlayStyles,
	isSpecimen,
	makePopoverPanel,
	showPanel,
	whenConnected,
} from "../../focus/surface.ts"
import { stop, triggerMotion } from "@mapletechlabs/tessera/web/motion"
import { definePrimitive, part, type Primitive } from "../define.ts"
import { textOf } from "./overlay.ts"
import { uniqueId } from "../../unique-id.ts"

const DELAY_MS = 600
/** How long after a tooltip hides the next one skips its delay and its entrance. */
const WARM_MS = 300
const showing = new WeakMap<Document, () => void>()
const warmUntil = new WeakMap<Document, number>()

/** Whether a tooltip of `document` hid within the last `WARM_MS`. */
const isWarm = (document: Document) => Date.now() < (warmUntil.get(document) ?? 0)

/** Hides an open `bubble` and starts the warm spell. */
const hideBubble = (document: Document, bubble: HTMLElement) => {
	if (bubble.dataset.open === undefined) return
	hidePanel(bubble)
	warmUntil.set(document, Date.now() + WARM_MS)
}

/**
 * Shows `bubble` above `anchor` (below when it does not fit). It is placed before its entrance
 * starts, so the entrance knows the side it landed on; a warm show has no entrance.
 */
const showBubble = (bubble: HTMLElement, anchor: Element, warm: boolean) => {
	const wasOpen = bubble.dataset.open !== undefined
	showPanel(bubble, { modal: false, inPlace: false })
	applyPlacement(bubble, measureNode(anchor), { side: "top", align: "center", gap: 6 })
	if (warm) stop(bubble, "enter")
	else if (!wasOpen) triggerMotion(bubble, "enter")
}

export const primitive = definePrimitive("tooltip", ({ document, tag, outer }) => {
	const node = outer("span")
	const content = part(document, "span", "content")
	// At create, not first open: a closed panel's hiding rule must be there before it draws.
	installOverlayStyles(document)
	const bubble = makePopoverPanel(part(document, "span", "bubble"))
	bubble.setAttribute("role", "tooltip")
	bubble.id = uniqueId("tooltip")
	node.append(content, bubble)
	let label = ""
	let timer: ReturnType<typeof setTimeout> | undefined
	let inPlace = false

	const control = (): Element | null => tabbables(content)[0] ?? content.firstElementChild
	const describe = () => {
		const target = control()
		if (target === null) return
		if (label === "") target.removeAttribute("aria-describedby")
		else target.setAttribute("aria-describedby", bubble.id)
	}
	const hide = () => {
		if (timer !== undefined) clearTimeout(timer)
		timer = undefined
		if (inPlace) return
		hideBubble(document, bubble)
		if (showing.get(document) === hide) showing.delete(document)
	}
	const show = () => {
		timer = undefined
		if (label === "") return
		if (showing.get(document) !== hide) showing.get(document)?.()
		if (inPlace) showPanel(bubble, { modal: false, inPlace })
		else showBubble(bubble, content, isWarm(document))
		showing.set(document, hide)
	}
	const later = () => {
		if (timer !== undefined || bubble.dataset.open !== undefined) return
		if (isWarm(document)) show()
		else timer = setTimeout(show, DELAY_MS)
	}

	content.addEventListener("pointerenter", (event) => {
		if (event.pointerType !== "touch") later()
	})
	content.addEventListener("pointerleave", hide)
	content.addEventListener("pointerdown", hide)
	content.addEventListener("focusin", (event) => {
		const target = event.target
		if (target instanceof Element && target.matches(":focus-visible")) show()
	})
	content.addEventListener("focusout", hide)
	content.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && bubble.dataset.open !== undefined) {
			event.preventDefault()
			hide()
		}
	})
	whenConnected(node)(() => {
		describe()
		inPlace = isSpecimen(node)
		if (inPlace) {
			node.dataset.specimen = ""
			show()
		}
	})

	const primitive: Primitive = {
		tag,
		outer: node,
		content,
		set: (name, value) => {
			if (name !== "label") return
			label = textOf(value)
			bubble.textContent = label
			describe()
			if (label === "") hide()
		},
		events: undefined,
		dispose: hide,
	}
	return primitive
})

/**
 * A tooltip a leaf draws for one of its own controls (the message toolbar, a reaction pill): the
 * `tooltip` recipe's bubble in the top layer above `trigger`, after `delay`, one per document.
 */
export const attachTip = (
	document: Document,
	trigger: HTMLElement,
	content: () => ReadonlyArray<Node | string>,
	options: { readonly delay: number; readonly look?: string },
): HTMLElement => {
	installOverlayStyles(document)
	const host = document.createElement("span")
	host.dataset.ts = "tooltip"
	const bubble = makePopoverPanel(part(document, "span", "bubble"))
	bubble.setAttribute("role", "tooltip")
	bubble.id = uniqueId("tooltip")
	if (options.look !== undefined) bubble.dataset.look = options.look
	host.append(bubble)
	trigger.setAttribute("aria-describedby", bubble.id)
	let timer: ReturnType<typeof setTimeout> | undefined
	const hide = () => {
		if (timer !== undefined) clearTimeout(timer)
		timer = undefined
		hideBubble(document, bubble)
		if (showing.get(document) === hide) showing.delete(document)
	}
	const show = () => {
		timer = undefined
		if (!trigger.isConnected) return
		if (showing.get(document) !== hide) showing.get(document)?.()
		bubble.replaceChildren(...content())
		showBubble(bubble, trigger, isWarm(document))
		showing.set(document, hide)
	}
	trigger.addEventListener("pointerenter", (event) => {
		if (event.pointerType === "touch" || timer !== undefined) return
		if (isWarm(document)) show()
		else timer = setTimeout(show, options.delay)
	})
	trigger.addEventListener("pointerleave", hide)
	trigger.addEventListener("pointerdown", hide)
	trigger.addEventListener("focus", () => {
		if (trigger.matches(":focus-visible")) show()
	})
	trigger.addEventListener("blur", hide)
	trigger.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && bubble.dataset.open !== undefined) hide()
	})
	return host
}
