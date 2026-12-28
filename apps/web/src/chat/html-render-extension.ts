/**
 * The `HtmlRender` extension on the web: a bot's page in a sandboxed frame. It lives with the app, not in
 * `@hazel/ui`, because it speaks the domain's frame protocol (`@hazel/domain/html-render`). `allow-scripts`
 * without `allow-same-origin` keeps the page in an opaque origin, away from the app's cookies and API.
 */
import {
	clampHtmlRenderHeight,
	htmlRenderFitHeight,
	htmlRenderThemeMessage,
	isHtmlRenderInlineRequest,
	isHtmlRenderPointerLeft,
	readHtmlRenderContentHeight,
	readHtmlRenderLinkRequest,
} from "@hazel/domain/html-render"
import { HtmlRender } from "@hazel/ui/extensions/HtmlRender"
import { hazelAppStyles } from "@hazel/ui/style/index"
import { webExtension } from "@hazel/ui/web/extensions"
import { applyWebStyle } from "@hazel/ui/web/style"
import {
	frameSrc,
	HTML_RENDER_INLINE_MAX_HEIGHT,
	markPointerOutside,
	readDocumentTheme,
	takeLinkSlot,
} from "./html-render"

type Props = typeof HtmlRender.props.Type

/** The message row's content column starts this far in (avatar, gap, row padding). */
const CONTENT_INSET = "2.625rem"

const partEl = <K extends keyof HTMLElementTagNameMap>(tag: K, name: string) => {
	const node = document.createElement(tag)
	node.dataset.tsPart = name
	return node
}

const control = (label: string, onPress: () => void) => {
	const button = partEl("button", "control")
	applyWebStyle(button, hazelAppStyles.htmlRenderControl)
	button.type = "button"
	button.textContent = label
	button.addEventListener("click", onPress)
	return button
}

export const htmlRenderExtension = webExtension(HtmlRender, (container, initial, send) => {
	let props: Props = initial
	const fullscreen = initial.mode === "fullscreen"
	const root = partEl("div", "root")
	root.toggleAttribute("data-open", fullscreen)
	if (fullscreen) root.style.height = "75dvh"
	else {
		// The page keeps 8px around its content (`BASE_CSS`, `@hazel/domain/html-render`): the frame is that
		// much wider on each side, so the content lines up with the message's text.
		root.style.marginLeft = `calc(${CONTENT_INSET} - 0.5rem)`
		root.style.marginRight = "-0.5rem"
	}
	const viewport = partEl("div", "viewport")
	applyWebStyle(viewport, hazelAppStyles.htmlRenderViewport)
	// What the status pins to.
	viewport.classList.add("relative")
	if (fullscreen) viewport.style.height = "100%"
	const status = partEl("div", "status")
	const controls = partEl("div", "controls")
	applyWebStyle(controls, hazelAppStyles.htmlRenderControls)
	root.append(viewport, controls)
	container.replaceChildren(root)

	let frame: HTMLIFrameElement | null = null
	let contentHeight: number | null = null
	let isLoaded = false
	let isExpanded = false

	const heights = () => {
		const fitted =
			contentHeight === null ? clampHtmlRenderHeight(props.height) : htmlRenderFitHeight(contentHeight)
		const isTall = fitted > HTML_RENDER_INLINE_MAX_HEIGHT
		return { fitted, isTall, shown: isTall && !isExpanded ? HTML_RENDER_INLINE_MAX_HEIGHT : fitted }
	}

	const postTheme = () =>
		frame?.contentWindow?.postMessage(htmlRenderThemeMessage(readDocumentTheme()), "*")

	const draw = () => {
		const { fitted, isTall, shown } = heights()
		if (!fullscreen) {
			viewport.style.height = `${shown}px`
			viewport.classList.toggle("mask-b-from-[calc(100%-4rem)]", isTall && !isExpanded)
		}
		if (frame !== null) {
			frame.style.height = fullscreen ? "100%" : `${fitted}px`
			frame.style.colorScheme = isLoaded ? readDocumentTheme().appearance : ""
			frame.style.visibility = isLoaded ? "" : "hidden"
		}
		status.hidden = isLoaded && !props.failed
		status.toggleAttribute("data-invalid", props.failed)
		applyWebStyle(status, hazelAppStyles.htmlRenderStatus({ fullscreen, invalid: props.failed }))
		status.classList.toggle("animate-pulse", !fullscreen && !isLoaded && !props.failed)
		status.textContent = props.failed
			? `Unable to load ${props.title}`
			: fullscreen && !isLoaded
				? "Loading…"
				: ""
		if (!isLoaded && !props.failed) status.setAttribute("aria-hidden", "true")
		else status.removeAttribute("aria-hidden")
		controls.replaceChildren(
			...(fullscreen || props.src === null || props.failed
				? []
				: [
						...(isTall
							? [
									control(isExpanded ? "Show less" : "Show more", () => {
										isExpanded = !isExpanded
										draw()
									}),
								]
							: []),
						control("Full screen", () => send("fullscreen", {})),
					]),
		)
	}

	const mount = () => {
		// A frame keeps the page it loaded: a fresh URL for the same render never reloads it.
		if (frame !== null || props.src === null || props.failed) return
		frame = partEl("iframe", "frame")
		applyWebStyle(frame, hazelAppStyles.htmlRenderFrame)
		frame.setAttribute("sandbox", "allow-scripts")
		frame.setAttribute("referrerpolicy", "no-referrer")
		frame.setAttribute("loading", fullscreen ? "eager" : "lazy")
		frame.title = props.title
		frame.src = frameSrc(props.src, readDocumentTheme(), fullscreen ? "fullscreen" : "inline")
		frame.addEventListener("load", () => {
			postTheme()
			isLoaded = true
			draw()
		})
		viewport.prepend(frame)
	}

	const onMessage = (event: MessageEvent) => {
		if (frame === null || event.source !== frame.contentWindow) return
		const height = readHtmlRenderContentHeight(event.data)
		if (height !== undefined) {
			// The page reports once it is parsed and themed: it shows from then on.
			contentHeight = height
			isLoaded = true
			return draw()
		}
		if (isHtmlRenderPointerLeft(event.data)) return markPointerOutside()
		if (isHtmlRenderInlineRequest(event.data)) {
			if (fullscreen) send("leaveFullscreen", {})
			return
		}
		const url = readHtmlRenderLinkRequest(event.data)
		const isReader = document.activeElement === frame && (navigator.userActivation?.isActive ?? false)
		if (url !== undefined && isReader && takeLinkSlot()) send("openLink", { url })
	}
	window.addEventListener("message", onMessage)

	// The app's theme can change under the page (mode, brand, gray, radius).
	const observer = new MutationObserver(postTheme)
	observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] })

	// The render is its own list child under its message (`MessageList.ts`), and a message row is as
	// tall as its avatar: a message of only a render would leave the rest of the avatar's height
	// between the name and the page. The frame starts where the message's body ends instead.
	const messageAbove = (): HTMLElement | null => {
		const sibling = container.closest('[data-ts="ext"]')?.parentElement?.previousElementSibling
		return sibling instanceof HTMLElement && sibling.dataset.ts === "message" ? sibling : null
	}
	const hang = () => {
		const body = messageAbove()?.querySelector('[data-ts-part="body"]')
		// The body stretches to the avatar's height: its content ends at its last drawn child.
		const bottom = Math.max(
			-Infinity,
			...Array.from(body?.children ?? [])
				.map((child) => child.getBoundingClientRect())
				.filter((box) => box.height > 0)
				.map((box) => box.bottom),
		)
		const current = Number.parseFloat(root.style.marginTop) || 0
		const natural = root.getBoundingClientRect().top - current
		const lift = Number.isFinite(bottom) ? Math.min(0, Math.round(bottom - natural)) : 0
		if (lift !== current) root.style.marginTop = lift === 0 ? "" : `${lift}px`
	}
	const rows = new ResizeObserver(hang)
	if (!fullscreen) {
		rows.observe(root)
		requestAnimationFrame(() => {
			const message = messageAbove()
			if (message !== null) rows.observe(message)
			hang()
		})
	}

	viewport.append(status)
	mount()
	draw()
	return {
		update: (next) => {
			props = next
			mount()
			draw()
		},
		dispose: () => {
			window.removeEventListener("message", onMessage)
			observer.disconnect()
			rows.disconnect()
		},
	}
})
