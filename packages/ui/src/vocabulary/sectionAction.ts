import * as View from "@effect/ui/View"
import { method, type MethodArgs, type NoTextContent } from "@mapletechlabs/tessera"
import type { MenuGroups } from "./content.ts"

/** A header action that opens a menu: its entries and the message for the chosen entry's id. */
export interface ActionMenu<Msg> {
	readonly _tag: "TesseraActionMenu"
	readonly entries: MenuGroups
	readonly select: (choice: { readonly id: string }) => Msg
}

/** `section.action(icon, actionMenu(entries, select), label)`: the "+" that opens a menu. */
export const actionMenu = <Msg>(
	entries: MenuGroups,
	select: (choice: { readonly id: string }) => Msg,
): ActionMenu<Msg> => ({ _tag: "TesseraActionMenu", entries, select })

const isActionMenu = (value: unknown): value is ActionMenu<unknown> =>
	typeof value === "object" && value !== null && "_tag" in value && value._tag === "TesseraActionMenu"

export interface ActionArgs extends MethodArgs {
	readonly args: [
		content: NoTextContent<this["Msg"]>,
		message: this["Msg"] | ActionMenu<this["Msg"]>,
		label?: string,
	]
}

export const sectionAction = method<ActionArgs>(function (content, message, label) {
	const base = new View.ElementBuilder<unknown, never, { press: {}; select: { id: string } }>("ts:action")
	const child = View.withFields(base, {
		elementProps: { label, entries: isActionMenu(message) ? message.entries : undefined },
	})
	const action = isActionMenu(message) ? child.on("select", message.select) : child.on("press", message)
	return View.withContent(this, [View.withNoTextContent(action, [content], { name: "tessera" })])
})
