import { TextField } from "@mapletechlabs/tessera"
import { controlled, count, flag, option, text, value } from "@mapletechlabs/tessera/vocabulary/spec"
import { Schema } from "effect"
import * as Content from "../content.ts"
import * as O from "../options.ts"
import { none, ids, menuChange, tag, type TagSpec } from "./shared.ts"

export const overlaysTags = {
	menu: tag({
		group: "overlays",
		web: "A3",
		ios: "S3",
		content: "none",
		props: { label: text, entries: value(Content.MenuGroups) },
		slots: ["trigger"],
		events: { select: ids, change: menuChange },
	}),
	contextMenu: tag({
		group: "overlays",
		web: "A3",
		ios: "S3",
		content: "elements",
		props: { entries: value(Content.MenuGroups) },
		events: { select: ids, change: menuChange },
	}),
	sheet: tag({
		group: "overlays",
		web: "A3",
		ios: "S3",
		content: "elements",
		// `style` `card` is today's floating phone sheet (the customer card).
		// `p5-sheet-detents`: `detent` is its height on a phone; `persistent` keeps a drag, a scrim tap
		// and Escape from dismissing it (a form with unsaved edits asks through `dismiss` only from its
		// own buttons).
		props: {
			open: flag,
			title: text,
			appearance: option(O.SheetStyle, "panel"),
			detent: option(O.SheetDetent, "fit"),
			persistent: flag,
			// Its content has the sheet's whole height and scrolls itself (a call's view, with its
			// controls at the foot); without it the sheet scrolls its content.
			// On a phone it stands at the `large` detent when none is given (it has no height to fit).
			fill: flag,
			// From the regular size class: its width, where it stands, and whether it draws a title row.
			width: option(O.SheetWidth, "regular"),
			placement: option(O.SheetPlacement, "center"),
			chrome: option(O.SheetChrome, "standard"),
		},
		events: { dismiss: none },
	}),
	dialog: tag({
		group: "overlays",
		web: "A3",
		ios: "S3",
		content: "elements",
		// `size` is the kit's modal width; `icon` heads the dialog as an icon tile (beside the
		// title, or above it in `danger`); `secondaryActions` sit at the footer's start.
		props: {
			open: flag,
			title: text,
			description: text,
			destructive: flag,
			size: option(O.DialogSize, "regular"),
			icon: value(O.IconName),
			iconTone: option(O.DialogIconTone, "accent"),
		},
		slots: ["actions", "secondaryActions"],
		events: { dismiss: none },
	}),
	popover: tag({
		group: "overlays",
		web: "A3",
		ios: "S3",
		content: "elements",
		// `anchorTo`: anchor at run `run` of the leaf keyed `key` (a mention in a message), not the slot.
		props: {
			open: flag,
			anchorTo: value(Content.LeafAnchor),
			// `hover` opens after a delay over the anchor (a hover card) and asks to close on
			// leave through `dismiss`; the renderer owns the delay.
			trigger: option(O.PopoverTrigger, "press"),
			// `regular`: one width (20rem, less on a narrow screen) whatever the panel's lines say; they
			// wrap inside it (a call's audio settings, whose hints change with each choice).
			width: option(O.PopoverWidth, "auto"),
			// `p5-adaptive`: at the compact size class the panel is a `card` sheet titled `title`
			// (a hover card on a phone), dismissed as a sheet is; `trigger` `hover` opens on a press there.
			compactSheet: flag,
			title: text,
		},
		slots: ["anchor"],
		events: { dismiss: none },
	}),
	toast: tag({
		group: "overlays",
		web: "A3",
		ios: "S3",
		content: "none",
		props: {
			open: flag,
			tone: option(O.BadgeTone, "neutral"),
			title: text,
			description: text,
			// Today's `loading` toast (a spinner; it stays until replaced).
			loading: flag,
		},
		slots: ["action"],
		events: { dismiss: none },
	}),
	tooltip: tag({ group: "overlays", web: "A3", ios: "S3", content: "elements", props: { label: text } }),
	// The full-screen image and video viewer: zoom, pan, swipe and
	// the thumbnail strip are the renderer's; `entries` is its menu (download, copy, open).
	lightbox: tag({
		group: "overlays",
		web: "A3",
		ios: "S3",
		content: "none",
		props: {
			open: flag,
			items: value(Schema.Array(Content.Attachment)),
			index: count,
			entries: value(Content.MenuGroups),
		},
		events: { change: Schema.Struct({ index: Schema.Finite }), select: ids, dismiss: none },
	}),
	emojiPicker: tag({
		group: "overlays",
		web: "A3",
		ios: "S3",
		content: "none",
		props: {
			open: flag,
			categories: value(Schema.Array(Content.EmojiCategory)),
			loading: flag,
			error: text,
		},
		events: { select: Schema.Struct({ emoji: Schema.String }), dismiss: none, retry: none },
	}),
	commandPalette: tag({
		group: "overlays",
		web: "A3",
		ios: "S3",
		content: "elements",
		props: {
			open: flag,
			placeholder: text,
			query: controlled(TextField.State),
			groups: value(Content.PaletteGroups),
			loading: flag,
			empty: text,
			title: text,
		},
		events: {
			change: TextField.ChangePayload,
			select: ids,
			back: none,
			dismiss: none,
		},
		commands: ["focus"],
	}),
} as const satisfies Readonly<Record<string, TagSpec>>
