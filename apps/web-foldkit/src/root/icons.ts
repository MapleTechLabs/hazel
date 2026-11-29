// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The frame's icons as Effect UI elements: the vocabulary's icons (`@hazel/ui`'s generated SVG
 * markup, the web's own glyphs) and the logo, with the root attributes today's icons carry
 * (`data-slot="icon"`, which the kit's classes size, a class, `aria-hidden`).
 */
import type { Html } from "@effect/ui/html"
import { iconSvgs } from "@hazel/ui/web/icons.generated"
import type { IconName } from "@hazel/ui/vocabulary/options"

interface SvgNode {
	readonly tag: string
	readonly attrs: Readonly<Record<string, string>>
	readonly children: ReadonlyArray<SvgNode | string>
}

const unescape = (value: string) =>
	value.replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")

/** The generated markup's tree: elements with quoted attributes, closing tags and text, nothing else. */
interface OpenNode {
	readonly tag: string
	readonly attrs: Readonly<Record<string, string>>
	readonly children: Array<SvgNode | string>
}

const parse = (markup: string): SvgNode => {
	const root: OpenNode = { tag: "", attrs: {}, children: [] }
	const stack: Array<OpenNode> = [root]
	const token = /<\/([\w-]+)>|<([\w-]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g
	for (const match of markup.matchAll(token)) {
		const [, close, open, attrText, selfClosing, text] = match
		const top = stack.at(-1) ?? root
		if (close !== undefined) stack.pop()
		else if (open !== undefined) {
			const attrs: Record<string, string> = {}
			for (const [, name, value] of (attrText ?? "").matchAll(/([\w:-]+)="([^"]*)"/g))
				if (name !== undefined && value !== undefined) attrs[name] = unescape(value)
			const node: OpenNode = { tag: open, attrs, children: [] }
			top.children.push(node)
			if (selfClosing !== "/") stack.push(node)
		} else if (text !== undefined && text.trim() !== "") top.children.push(unescape(text))
	}
	const svg = root.children[0]
	if (svg === undefined || typeof svg === "string") throw new Error("An icon's markup has no element")
	return svg
}

const LOGO =
	'<svg viewBox="0 0 266 219" fill="none" xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" clip-rule="evenodd" d="M155 124.5C167.167 122 187.955 109.3 194.355 96.5H194.351C186.184 82.1666 159.851 55 119.851 61C117.851 55.8333 111.351 43.4 101.351 35C89.3534 43 36.8548 167.5 93.3539 219C65.3542 210.167 7.65476 178.6 0.854757 123C-7.64524 53.5 48.8583 8.5 98.8548 8.5C113.448 8.5 132.429 10.7577 151.994 13.0847C199.458 18.7303 250.355 24.7841 250.355 0C270.189 29 289 137.5 172.5 183.5C172.846 182.02 173.227 180.493 173.618 178.927C177.936 161.629 183.427 139.631 155 124.5ZM146 88.5C146 93.1944 142.194 97 137.5 97C132.806 97 129 93.1944 129 88.5C129 83.8056 132.806 80 137.5 80C142.194 80 146 83.8056 146 88.5ZM120.788 136.708C92.0055 138.35 87.7744 156.553 89.2567 165.449C89.2567 169.308 95.9604 172.519 102.089 175.454C107.696 178.138 112.822 180.593 111.895 183.104C109.955 188.359 100.576 188.578 96.1295 188.031C99.9025 198.706 111.006 219.399 125.235 216.772C139.464 214.144 150.029 196.516 153.532 188.031C149.49 188.852 137.767 186.388 137.767 181.461C137.767 179.718 140.551 178.54 144.149 177.018C150.718 174.238 160 170.312 160 159.701C159.03 139.993 136.958 135.339 126.044 135.476C128.307 127.593 134.802 124.254 137.767 123.569C136.796 118.971 132.781 117.274 130.894 117C123.456 122.584 121.057 132.465 120.788 136.708Z" fill="currentColor"></path></svg>'

const parsed = new Map<string, SvgNode>()

const treeOf = (name: IconName | "logo"): SvgNode => {
	const cached = parsed.get(name)
	if (cached !== undefined) return cached
	const tree = parse(name === "logo" ? LOGO : iconSvgs[name])
	parsed.set(name, tree)
	return tree
}

type Element<M> = ReturnType<Html.H<M>["el"]>

const build = <M>(h: Html.H<M>, node: SvgNode | string): Element<M> | string =>
	typeof node === "string"
		? node
		: h
				.el(node.tag)
				.attrs(node.attrs)
				.children(...node.children.map((child) => build(h, child)))

/** The box the icon is drawn at before a class sizes it: its view box's. */
const sizeOf = (viewBox: string | undefined) => {
	const [, , width, height] = (viewBox ?? "0 0 18 18").split(/\s+/)
	return { width: width ?? "18", height: height ?? "18" }
}

/** Icon `name` (or the logo), decorative, sized by `className`. */
export const icon = <M>(h: Html.H<M>, name: IconName | "logo", className: string): Element<M> => {
	const tree = treeOf(name)
	const svg = h
		.el("svg")
		.attrs({ ...tree.attrs, ...sizeOf(tree.attrs.viewBox), "aria-hidden": "true", class: className })
	// The kit's classes size an icon by its slot; the logo is sized by its own class only.
	return (name === "logo" ? svg : svg.attr("data-slot", "icon")).children(
		...tree.children.map((child) => build(h, child)),
	)
}
