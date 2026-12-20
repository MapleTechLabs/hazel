import {
	definePrimitive as define,
	part,
	type WebPrimitive as Renderer,
} from "@mapletechlabs/tessera/web/primitives/define"
import { tags, type TagKey } from "../../vocabulary/spec.ts"

export * from "@mapletechlabs/tessera/web/primitives/define"
export type WebPrimitive = Renderer & { readonly key: TagKey }
export const definePrimitive = <K extends TagKey>(key: K, create: Renderer["create"]) => define(key, create)

/**
 * What a tag whose renderer its lane has not written draws: a dashed box naming the tag and lane
 * (`data-ts-stub=<lane>`), with a content parent so children still mount. Swift's twin is `NotImplementedView`.
 */
export const stubPrimitive = (key: TagKey): WebPrimitive => ({
	key,
	stub: true,
	create: ({ document, tag, outer }) => {
		const lane = tags[key].web
		const node = outer("div")
		node.dataset.tsStub = lane
		const label = part(document, "span", "stub")
		label.textContent = `${tag}: lane ${lane}`
		const content = part(document, "div", "content")
		node.append(label, content)
		return { tag, outer: node, content, set: () => {}, events: undefined }
	},
})
