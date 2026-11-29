// @vitest-environment happy-dom
/** Lane A1: small avatars' initials, the channel icon's named marks, and what the stylesheet owns. */
import { describe, expect, it } from "vitest"
import { create, type Primitive } from "../../../primitives.ts"
import type { Plain } from "../../define.ts"

const mount = (tag: string, props: Readonly<Record<string, Plain>>) => {
	const primitive = create(document, `hz:${tag}`) as Primitive
	for (const [name, value] of Object.entries(props)) primitive.set(name, value)
	document.body.append(primitive.outer)
	return { node: primitive.outer, set: primitive.set }
}

const part = (node: Element, name: string) => node.querySelector<HTMLElement>(`[data-hz-part=${name}]`)!

/** The content renderers' stylesheet, with runs of whitespace as one space. */
const sheet = () =>
	(document.head.querySelector("style[data-hz-renderer=content]")?.textContent ?? "").replace(/\s+/g, " ")

describe("hz:avatar initials", () => {
	it("draws one letter in the 16 and 20pt boxes, both from 24pt up", () => {
		for (const size of ["regular", "xxsmall", "inline"])
			expect(part(mount("avatar", { initials: "AL", size }).node, "initials").textContent).toBe("A")
		// No `size` set is `regular`.
		expect(part(mount("avatar", { initials: "AL" }).node, "initials").textContent).toBe("A")
		for (const size of ["xsmall", "row", "small", "medium", "large"])
			expect(part(mount("avatar", { initials: "AL", size }).node, "initials").textContent).toBe("AL")
	})

	it("follows the size when it changes after the initials", () => {
		const { node, set } = mount("avatar", { initials: "GH", size: "small" })
		set("size", "xxsmall")
		expect(part(node, "initials").textContent).toBe("G")
		set("size", "medium")
		expect(part(node, "initials").textContent).toBe("GH")
	})
})

describe("hz:channelIcon marks", () => {
	it("hides the hashtag from assistive tech and names a private channel's lock", () => {
		const { node, set } = mount("channelIcon", {})
		const glyph = part(node, "glyph")
		expect(glyph.getAttribute("aria-hidden")).toBe("true")
		expect(glyph.hasAttribute("role")).toBe(false)
		set("private", true)
		expect(glyph.getAttribute("role")).toBe("img")
		expect(glyph.getAttribute("aria-label")).toBe("Private channel")
		expect(glyph.hasAttribute("aria-hidden")).toBe(false)
		set("private", false)
		expect(glyph.hasAttribute("role")).toBe(false)
		expect(glyph.getAttribute("aria-hidden")).toBe("true")
	})

	it("names the lock mark over a private customer's logo, and leaves the hidden glyph unnamed", () => {
		const { node } = mount("channelIcon", { customer: { name: "Linear", initials: "L" }, private: true })
		const lock = part(node, "lock")
		expect(lock.hidden).toBe(false)
		expect(lock.getAttribute("role")).toBe("img")
		expect(lock.getAttribute("aria-label")).toBe("Private channel")
		expect(lock.title).toBe("Private channel")
		expect(part(node, "glyph").hasAttribute("role")).toBe(false)
	})

	it("names the partners and the sync mark, and unnames them when they go", () => {
		const { node, set } = mount("channelIcon", {
			partners: [
				{ name: "Maple", initials: "M" },
				{ name: "Acme", initials: "A" },
				{ name: "Globex", initials: "G" },
			],
			sync: "slack",
		})
		const partners = part(node, "partners")
		expect(partners.getAttribute("role")).toBe("img")
		// Every partner is named, though only two marks are drawn.
		expect(partners.getAttribute("aria-label")).toBe("Shared with Maple, Acme, Globex")
		expect(partners.title).toBe("Shared with Maple, Acme, Globex")
		const sync = part(node, "sync")
		expect(sync.getAttribute("role")).toBe("img")
		expect(sync.getAttribute("aria-label")).toBe("Synced with Slack")
		set("sync", "discord")
		expect(sync.getAttribute("aria-label")).toBe("Synced with Discord")
		set("sync", "none")
		set("partners", [])
		for (const mark of [sync, partners]) {
			expect(mark.hidden).toBe(true)
			expect(mark.hasAttribute("role")).toBe(false)
			expect(mark.hasAttribute("aria-label")).toBe(false)
		}
	})
})

describe("the content stylesheet", () => {
	it("is installed by a heading and an empty state, whose titles it balances", () => {
		mount("heading", { level: "1" })
		mount("emptyState", { title: "Nothing here" })
		expect(sheet()).toContain(
			"[data-hz=heading], [data-hz=emptyState] > :is([data-hz-part=title], [data-hz-part=description]) { text-wrap: balance; }",
		)
	})

	it("cuts rings from the surface under them: a panel's overlay, a tile's surface, else the page", () => {
		mount("avatar", { name: "Ada" })
		const css = sheet()
		expect(css).toContain(
			":where([data-hz=statTile], [data-hz=composer]) { --hz-cutout: var(--hz-color-surface); }",
		)
		expect(css).toMatch(
			/\[data-hz=dialog\][^{]*\[data-hz=toast\], \[data-hz=commandPalette\]\) > \[data-hz-part=panel\]\) \{ --hz-cutout: var\(--hz-color-overlay\); \}/,
		)
		// A popover's panel holds its anchor, which is drawn in place on the page: it keeps the page's.
		expect(css).toContain(
			":where([data-hz=popover] > [data-hz-part=panel] > :not([data-hz-slot=anchor])) { --hz-cutout: var(--hz-color-overlay); }",
		)
		expect(css).not.toMatch(/\[data-hz=popover\][^{>]*\) > \[data-hz-part=panel\]\) \{/)
		// A tile paints the page's colour, as a card does.
		expect(css).toMatch(
			/\[data-hz=frame\]:is\([^{]*\[data-surface=tile\][^{]*\{ --hz-cutout: var\(--hz-color-bg\); \}/,
		)
		// No ring is the page's colour outright: each reads the surface first.
		expect(css).not.toMatch(/box-shadow: 0 0 0 [\d.]+px var\(--hz-color-bg\)/)
		expect(css).toContain(
			"[data-hz=avatarStack]:not([data-layout=pair]) > [data-hz] { box-shadow: inset 0 0 0 1px var(--hz-cutout, var(--hz-color-bg)); }",
		)
		expect(css).toContain(
			"[data-hz=avatar][data-presence] > [data-hz-part=presence] { border-color: var(--hz-cutout, var(--hz-color-bg)); }",
		)
	})

	it("keeps every hover fill behind a hovering pointer, and shows the copy chip where none hovers", () => {
		mount("richText", { blocks: [] })
		const css = sheet()
		// Outside a media block, the only `:hover` left reveals the copy chip (touch has its own rule).
		const outside = css.replace(/@media \([^)]*\) \{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "")
		expect(outside.match(/[^{}]*:hover[^{}]*\{[^{}]*\}/g)?.map((rule) => rule.trim())).toEqual([
			"[data-hz=richText] [data-hz-part=codeFrame]:hover [data-hz-part=codeCopy], [data-hz=richText] [data-hz-part=codeCopy]:focus-visible { opacity: 1; }",
		])
		expect(css).toContain(
			"@media (hover: none) { [data-hz=richText] [data-hz-part=codeCopy] { opacity: 1; } }",
		)
	})

	it("draws richText's markdown as a message's: an underlined link, a barred quote, mono inline code", () => {
		const { node } = mount("richText", {
			blocks: [
				[0, ["See ", [2, "the docs", "https://example.com"], " or ", [3, "run()"]]],
				[3, ["Quoted"]],
			],
		})
		expect(part(node, "code").firstElementChild?.tagName).toBe("CODE")
		expect(part(node, "quote").tagName).toBe("BLOCKQUOTE")
		const css = sheet()
		expect(css).toContain("[data-hz=richText] [data-hz-part=link] { text-decoration: underline; }")
		expect(css).toContain("[data-hz=richText] [data-hz-part=code] > code { font: inherit; }")
		expect(css).toMatch(
			/\[data-hz=richText\] > \[data-hz-part=quote\]::before \{[^}]*width: var\(--hz-space-1\);[^}]*background-color: var\(--hz-color-primary\); \}/,
		)
	})

	it("gives a bar banner's fill-less action the band's ink, and leaves a filled one its own", () => {
		const { node } = mount("banner", { style: "bar", tone: "accent", title: "New messages" })
		const css = sheet()
		const plain = "[data-hz=banner][data-style=bar] [data-hz-slot=actions] [data-hz=button]"
		const scoped = `${plain}:is([data-variant=ghost], [data-variant=quiet])`
		expect(css).toContain(`${scoped} { color: inherit; }`)
		// Every rule on a bar's action names the fill-less variants.
		expect(css.split(plain).length - 1).toBe(css.split(scoped).length - 1)
		const slot = document.createElement("div")
		slot.dataset.hzSlot = "actions"
		const buttons = ["ghost", "quiet", "secondary", "outline"].map((variant) => {
			const button = mount("button", { variant, label: "Jump" }).node
			slot.append(button)
			return button
		})
		part(node, "content").append(slot)
		expect(buttons.map((button) => button.matches(scoped))).toEqual([true, true, false, false])
	})

	it("draws a warning status dot in the mark's amber, which reads on a light page", () => {
		mount("text", { dot: true, tone: "warning" })
		expect(sheet()).toContain(
			"[data-hz=text][data-dot][data-tone=warning]::before { background: var(--hz-color-warning-mark); }",
		)
	})
})
