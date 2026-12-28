import { count, flag, option, text, value } from "@mapletechlabs/tessera/vocabulary/spec"
import { Schema } from "effect"
import * as Content from "../content.ts"
import * as O from "../options.ts"
import { sectionAction } from "../sectionAction.ts"
import { none, ids, move, tag, type TagSpec } from "./shared.ts"

export const structureTags = {
	screen: tag({
		group: "structure",
		web: "A4",
		ios: "S4",
		content: "elements",
		// `surface`: the sidebar's column, or a phone tab's page (`screen-surface`).
		props: {
			title: text,
			back: flag,
			surface: option(O.ScreenSurface, "sidebar"),
			// `fill`: the content runs edge to edge at the screen's whole height and scrolls itself (a
			// conversation's list over its composer, a web view); otherwise the screen scrolls it.
			fill: flag,
			// A line under the title; breadcrumbs over it (`crumb` reports the one pressed).
			subtitle: text,
			crumbs: value(Schema.Array(Content.Crumb)),
			// `inlineCrumbs`: the crumbs lead the title on its own line (`# general › Thread`), so a bar
			// with crumbs stays one row tall; `titleIcon` is a mark before the title (a thread's).
			inlineCrumbs: flag,
			titleIcon: value(O.IconName),
			// `centered` as a flow of steps (`p4-onboarding-column`): a wider column on a stage of one
			// height, so each step's heading starts at the same place and its last row (a `pinned`
			// stack, Back and Continue) ends at the same place.
			flow: flag,
			// `p5-adaptive`: the back button shows only at the compact size class, where screens stack
			// (a channel pushed over the channel list on a phone, beside it on a wide screen).
			// At the compact size class `inlineCrumbs` and `titleIcon` are dropped: the back button
			// and the title say where the screen is.
			compactBack: flag,
			// A large title that shrinks into the bar as the content scrolls (a phone tab's root).
			largeTitle: flag,
		},
		// `floatingAction`: the screen's primary action, a round button over the content's end corner.
		// `aside` is `centered`'s brand panel beside the card (regular size class only);
		// `meta` holds badges after the title; `leading` a mark over the title in `centered` (an
		// invitation's workspace logo, `p4-avatar-xl`), elsewhere at the content's start. `barLeading`
		// is the bar's start, as `toolbar` is its end (a phone tab's workspace switcher).
		slots: ["toolbar", "floatingAction", "aside", "meta", "leading", "barLeading"],
		events: { back: none, crumb: Schema.Struct({ index: Schema.Finite }) },
	}),
	navigation: tag({
		group: "structure",
		web: "A4",
		ios: "S4",
		content: "elements",
		// `hidden`: a pushed screen has the whole height, the tab bar around this shows at the root.
		props: { pushedTabBar: option(O.PushedTabBar, "visible") },
		// `rootToolbar`: items at the end of the root screen's bar, whatever screen is the root (a
		// phone's account button on every tab).
		slots: ["rootToolbar"],
		events: { pop: Schema.Struct({ depth: Schema.Finite }) },
	}),
	tabBar: tag({
		group: "structure",
		web: "A4",
		ios: "S4",
		content: "elements",
		props: {
			tabs: value(Schema.Array(Content.Tab)),
			selected: text,
			// In-page tabs, and tabs the user drags to reorder (saved views).
			appearance: option(O.TabBarStyle, "app"),
			reorderable: flag,
			// Below today's `md` a `page` bar is a native select (`p4-mobile-select-tabs`); web only.
			collapse: flag,
		},
		// `accessory` (an `app` bar's): what stays in reach over the bar on every tab, a running call's
		// bar. iOS draws it as the system's tab bar accessory; the web puts it over the bar.
		slots: ["accessory"],
		events: { change: ids, move },
	}),
	splitView: tag({
		group: "structure",
		web: "A4",
		ios: "S4",
		content: "elements",
		// `rail` is an icon column before the sidebar; `detail` a side panel after the
		// content (a thread, the assistant, a preview), `resizable` by its edge, which reports
		// `resize`; a sheet on the compact size class.
		// The edge's name (`resizeLabel`), the panel's limits (0: the renderer's 320, 1200 and 400),
		// a compact leading sheet for the sidebar (`sidebarSheet`, shown while `sidebarOpen`), and the
		// sheets' own dismissals (a scrim tap, a swipe, Escape).
		props: {
			sidebarCollapsed: flag,
			detailWidth: count,
			resizable: flag,
			resizeLabel: text,
			detailMin: count,
			detailMax: count,
			contentMin: count,
			sidebarSheet: flag,
			sidebarOpen: flag,
		},
		slots: ["sidebar", "rail", "detail"],
		events: {
			resize: Schema.Struct({ width: Schema.Finite }),
			resetEdge: none,
			dismissSidebar: none,
			dismissDetail: none,
		},
	}),
	section: tag({
		methods: { action: sectionAction },
		group: "structure",
		web: "A4",
		ios: "S4",
		content: "elements",
		// Header actions: `.action(icon, message, label)` appends an `ts:action` (`Tessera.ts`).
		props: {
			title: text,
			collapsible: flag,
			collapsed: flag,
			reorderable: flag,
			// Its header's look (`section-style`): a sidebar's group, the channel tree's, a phone list's, the inbox's.
			appearance: option(O.SectionStyle, "sidebar"),
		},
		events: { toggle: Schema.Struct({ collapsed: Schema.Boolean }), move },
	}),
	item: tag({
		group: "structure",
		web: "A4",
		ios: "S4",
		content: "elements",
		props: {
			title: text,
			subtitle: text,
			// Quieter text on the title's line, after it (an address after a page's title); it gives way
			// before the title does.
			detail: text,
			badge: count,
			emphasized: flag,
			selected: flag,
			// The keyboard's row in a `listbox` list: drawn as under the pointer, kept in view, and the
			// option assistive tech reads while focus stays in the field. The screen moves it.
			current: flag,
			disabled: flag,
			// Dimmed but still pressable (a muted channel, a discover row).
			muted: flag,
			// It removes or ends something (a message's Delete): danger ink.
			destructive: flag,
			nested: option(O.ItemNesting, "none"),
			// An unread mark at the row's start: the sidebar's edge `pip` or activity's brand `dot`.
			unread: option(O.ItemUnreadMark, "none"),
			titleLines: option(O.LineCount, "1"),
			subtitleLines: option(O.LineCount, "1"),
			// `large`: a 40pt avatar or icon tile leads the row, top aligned.
			leadingSize: option(O.ItemLeadingSize, "regular"),
			// `switcher` and `account`: a sidebar's org switcher and account card (`p4-sidebar-account-card`).
			appearance: option(O.ItemStyle, "row"),
			// A keyboard shortcut hint at the row's end; web only, iOS ignores it.
			shortcut: text,
			href: text,
			// `p5-row-actions`: what the row lets the user do, declared once (`Content.RowAction`):
			// swipes and a long-press menu on touch, hover buttons and a right-click menu with a pointer.
			// Each raises `action` with its id.
			rowActions: value(Schema.Array(Content.RowAction)),
		},
		// `actions`: controls shown on hover or focus within (always on touch), after `trailing`; they
		// never grow the row (`item-hover-trailing`, `item-hover-action`). Prefer `rowActions`.
		slots: ["leading", "trailing", "actions"],
		// `hover`: the pointer moved onto the row, never a row moving under a still pointer (a list that
		// scrolls or changes); a listbox's screen moves `current` there, so pointer and keys share one row.
		events: { press: none, longPress: none, action: ids, hover: none },
		commands: ["scrollTo", "measure"],
	}),
	// A label and its value (`detail/parts.ts` `property`, a `dl` row); the value is the
	// children (text, a badge, a link). Inside a `section` or `frame`, rows align their labels.
	property: tag({
		group: "structure",
		web: "A4",
		ios: "S4",
		content: "elements",
		// `justified` (`pk0-facts`): one row, the value at its end (customers' evidence facts).
		props: { label: text, description: text, appearance: option(O.PropertyStyle, "column") },
	}),
	// A header that shows or hides its children (`ui/thought-line.ts`, customers'
	// `disclosure`, a reasoning step); `running` marks work in progress.
	disclosure: tag({
		group: "structure",
		web: "A4",
		ios: "S4",
		content: "elements",
		// `icon` (`disclosure-glyph`): the thought line's glyph leads and the chevron trails it.
		props: {
			title: text,
			subtitle: text,
			open: flag,
			running: flag,
			icon: value(O.IconName),
			tone: option(O.DisclosureTone, "default"),
		},
		slots: ["trailing"],
		events: { toggle: Schema.Struct({ open: Schema.Boolean }) },
	}),
	// Where a wizard is (onboarding's "Step 2 of 6" and its segments).
	stepper: tag({
		group: "structure",
		web: "A4",
		ios: "S4",
		content: "none",
		props: { steps: count, current: count, label: text },
	}),
	// A bar over the page's bottom edge while `open`: the bulk actions for a selection,
	// unsaved changes. `label` says what it acts on; `dismiss` is its close (clear the selection).
	actionBar: tag({
		group: "structure",
		web: "A4",
		ios: "S4",
		content: "none",
		props: { open: flag, label: text },
		slots: ["actions"],
		events: { dismiss: none },
	}),
	// Internal: what the builders compile slots and extensions to; never named in a screen.
	slot: tag({
		internal: true,
		group: "internal",
		web: "A1",
		ios: "S1",
		content: "elements",
		props: { name: text },
	}),
	action: tag({
		internal: true,
		group: "internal",
		web: "A4",
		ios: "S4",
		content: "elements",
		// A press, or with `entries` a menu whose choice raises `select` (`section.action`).
		props: { label: text, entries: value(Content.MenuGroups) },
		events: { press: none, select: ids },
	}),
	ext: tag({
		internal: true,
		group: "internal",
		web: "A1",
		ios: "S0",
		content: "elements",
		props: { ext: text, args: value(Schema.Unknown) },
		slots: ["fallback"],
		commands: ["focus", "blur", "select", "measure", "scrollTo"],
	}),
} as const satisfies Readonly<Record<string, TagSpec>>
