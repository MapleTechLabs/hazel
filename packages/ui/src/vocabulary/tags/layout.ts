import { count, flag, option, text, value } from "@mapletechlabs/tessera/vocabulary/spec"
import { Schema } from "effect"
import * as Content from "../content.ts"
import * as O from "../options.ts"
import { none, move, tag, type TagSpec } from "./shared.ts"

export const layoutTags = {
	stack: tag({
		group: "layout",
		web: "A1",
		ios: "S1",
		content: "elements",
		props: {
			axis: option(O.StackAxis, "vertical"),
			density: option(O.StackDensity, "regular"),
			align: option(O.StackAlign, "stretch"),
			// A row's children wrap onto more lines (`pk0-wrap-row`); drawn only at the regular size
			// class (a desk's key hint bar, `pk0-web-only`).
			wrap: flag,
			regularOnly: flag,
			// Drawn only at the compact size class (`p5-adaptive`): what a phone shows in place of a
			// `regularOnly` part (a list's action row where a wide screen has a page header).
			compactOnly: flag,
			// The row sticks to its scroll area's bottom edge while
			// the content scrolls under it, on the page's ground (a flow's Back and Continue).
			pinned: flag,
			// A flow's step as it is entered (`p4-onboarding-step-motion`): the stack plays its enter
			// motion once, when it is first drawn with the flag.
			entering: flag,
			// A page's gutter inside the stack.
			inset: option(O.StackInset, "none"),
		},
		commands: ["measure"],
	}),
	spacer: tag({ group: "layout", web: "A1", ios: "S1", content: "none" }),
	scroll: tag({
		group: "layout",
		web: "A1",
		ios: "S1",
		content: "elements",
		props: { axis: option(O.ScrollAxis, "vertical"), inset: option(O.StackInset, "none") },
		commands: ["scrollTo"],
	}),
	frame: tag({
		group: "layout",
		web: "A1",
		ios: "S1",
		content: "elements",
		props: { surface: option(O.FrameSurface, "card") },
		// A row under a hairline at the frame's end, its parts at either end.
		slots: ["footer"],
		commands: ["measure"],
	}),
	// `label` (`p4-divider-label`, sign-in's `or`): text between the hairline's two halves.
	divider: tag({ group: "layout", web: "A1", ios: "S1", content: "none", props: { label: text } }),
	// Children in equal columns (KPI tiles, integration cards, settings cards); one column
	// on the compact size class. `density` is its gap, as a stack's.
	grid: tag({
		group: "layout",
		web: "A1",
		ios: "S1",
		content: "elements",
		props: {
			columns: option(O.GridColumns, "auto"),
			density: option(O.StackDensity, "regular"),
			// The columns on the compact size class.
			compact: option(O.GridCompactColumns, "1"),
		},
	}),
	callStage: tag({
		group: "layout",
		web: "A1",
		ios: "S1",
		content: "none",
		props: { label: text, layout: option(O.CallStageLayout, "gallery") },
		slots: ["header", "tiles", "strip", "controls"],
	}),
	list: tag({
		group: "collections",
		web: "A4",
		ios: "S5",
		content: "elements",
		props: {
			// `listbox`: options a field drives (a command palette's results); focus stays in the field.
			role: option(O.ListRole, "list"),
			// Its accessible name (a listbox's "Results").
			label: text,
			anchor: option(O.ListAnchor, "start"),
			stickToBottom: flag,
			// `loading`: the first load; the renderer draws skeleton rows (renderer-owned, no API).
			loading: flag,
			loadingStart: flag,
			loadingEnd: flag,
			reorderable: flag,
			// `p5-refresh`: pull to refresh on touch, which raises `refresh`; the spinner shows while
			// `refreshing`, so the page sets it until its reload lands. A pointer host draws nothing:
			// a page that wants a refresh button there puts one in its screen's toolbar.
			refreshable: flag,
			refreshing: flag,
		},
		// `overlay`: a bar floating over the list's top edge ("N new messages").
		slots: ["overlay"],
		events: { reachStart: none, reachEnd: none, move, refresh: none },
		commands: ["scrollTo"],
	}),
	listDivider: tag({
		group: "collections",
		web: "A4",
		ios: "S5",
		content: "none",
		props: { kind: option(O.ListDividerKind, "date"), label: text },
	}),
	// The app's data table (`ui/data-table.ts`). The screen sorts and slices the rows; the
	// table marks the sorted header, draws skeleton rows while `loading`, and with `selectable` a
	// checkbox column whose header reports `selectAll`. On iOS a row is a list row of its cells.
	table: tag({
		group: "collections",
		web: "A4",
		ios: "S5",
		content: "elements",
		props: {
			label: text,
			columns: value(Schema.Array(Content.TableColumn)),
			sort: value(Content.TableSort),
			selectable: flag,
			loading: flag,
			stickyHeader: flag,
			// Its own edge (`table-frame`) and how many skeleton rows `loading` draws (0: the renderer's 6).
			frame: option(O.TableFrame, "none"),
			loadingRows: count,
			rowActions: option(O.TableRowActions, "lastCell"),
		},
		events: {
			sort: Schema.Struct({ column: Schema.String }),
			selectAll: Schema.Struct({ selected: Schema.Boolean }),
		},
		commands: ["scrollTo"],
	}),
	// One row: its cells in column order. `current` is the keyboard row (j/k); `group` a heading row
	// spanning every column (`title`); `footer` the totals row; `actions` show on hover or focus.
	tableRow: tag({
		group: "collections",
		web: "A4",
		ios: "S5",
		content: "elements",
		props: {
			title: text,
			selected: flag,
			current: flag,
			groupHeader: flag,
			footer: flag,
			disabled: flag,
		},
		slots: ["actions"],
		events: { press: none, select: Schema.Struct({ selected: Schema.Boolean }) },
	}),
	// A cell: any content, aligned and sized by its column; `column` names it for iOS's row labels.
	tableCell: tag({
		group: "collections",
		web: "A4",
		ios: "S5",
		content: "elements",
		props: { column: text },
	}),
} as const satisfies Readonly<Record<string, TagSpec>>
