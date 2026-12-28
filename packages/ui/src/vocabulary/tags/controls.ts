import { TextField } from "@mapletechlabs/tessera"
import { controlled, count, flag, option, text, value } from "@mapletechlabs/tessera/vocabulary/spec"
import { Schema } from "effect"
import * as Content from "../content.ts"
import * as O from "../options.ts"
import { none, ids, textFieldEvents, tag, type TagSpec } from "./shared.ts"

export const controlsTags = {
	button: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		props: {
			label: text,
			icon: value(O.IconName),
			variant: option(O.ButtonVariant, "primary"),
			size: option(O.ButtonSize, "regular"),
			iconOnly: flag,
			circle: flag,
			// A toggle that is on (`aria-pressed`): a `chip` draws filled (`filter-chip`).
			selected: flag,
			// It is a toggle whatever its variant, so it says it is off too (`aria-pressed="false"`): a
			// call's mute. Without it only a `chip`, or a button that is `selected`, says anything.
			toggle: flag,
			// A quiet action that ends or removes something (a `ghost` hang up): danger ink. On a `toggle`
			// it says the on state is a loss (a muted mic).
			destructive: flag,
			// Where focus lands when the dialog or sheet it is in opens, in place of the first stop.
			autoFocus: flag,
			disabled: flag,
			loading: flag,
			// A filter chip's trailing remove mark, raising `remove`.
			removable: flag,
			// A quieter run before the label (`Sort` Priority, `Kind is` Risk) and an icon after it.
			detail: text,
			trailingIcon: value(O.IconName),
			// A key cap after the label (`pk0-action-shortcut`, a queue action's key); web only.
			shortcut: text,
			// `p5-adaptive`: drawn only at the regular size class (a secondary action a phone drops),
			// or as its icon alone at the compact size class (the label stays its accessible name).
			regularOnly: flag,
			compactIconOnly: flag,
		},
		events: { press: none, remove: none },
		commands: ["focus", "measure"],
	}),
	link: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		// `tone` `muted` and a leading `icon`: channel settings' "Back to channel" (`p4-channel-settings-header`).
		props: { label: text, href: text, tone: option(O.LinkTone, "accent"), icon: value(O.IconName) },
		events: { press: none },
	}),
	textField: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		props: {
			label: text,
			placeholder: text,
			description: text,
			value: controlled(TextField.State),
			error: text,
			disabled: flag,
			readOnly: flag,
			required: flag,
			monospace: flag,
			// The keyboard and hints; a masked value with a reveal button; a copy button
			// (`copy`); fixed text before or after the value (`example.com/`, `minutes`).
			inputKind: option(O.InputKind, "text"),
			secret: flag,
			copyable: flag,
			prefix: text,
			suffix: text,
			// The field takes focus when it is first drawn (`p4-field-autofocus`): a form's first field.
			autofocus: flag,
			// Maximum character length for inline names and constrained fields (0: no limit).
			maxLength: count,
			// The keyboard's return key and what it does (`p5-submit-label`).
			submitLabel: option(O.SubmitLabel, "default"),
		},
		events: { ...textFieldEvents, escape: none, copy: none },
		commands: ["focus", "blur", "select"],
	}),
	textArea: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		props: {
			label: text,
			placeholder: text,
			description: text,
			value: controlled(TextField.State),
			error: text,
			disabled: flag,
		},
		events: textFieldEvents,
		commands: ["focus", "blur", "select"],
	}),
	toggle: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		props: {
			label: text,
			description: text,
			checked: flag,
			disabled: flag,
			// A checkbox look, and its mixed state (a header row's "select all").
			appearance: option(O.ToggleStyle, "switch"),
			indeterminate: flag,
		},
		events: { change: Schema.Struct({ checked: Schema.Boolean }) },
	}),
	select: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		props: {
			label: text,
			placeholder: text,
			options: value(Schema.Array(Content.SelectOption)),
			value: text,
			disabled: flag,
			// The combobox: typing filters the options (label and description); `query`
			// reports the text for options the screen loads; `footer` holds a "Create ..." row.
			searchable: flag,
			// The control's width (`narrow`: a filter's `w-36`); the field still takes its row.
			width: option(O.FieldWidth, "auto"),
		},
		slots: ["footer"],
		events: {
			change: Schema.Struct({ value: Schema.String }),
			query: Schema.Struct({ text: Schema.String }),
		},
	}),
	searchField: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		props: {
			placeholder: text,
			value: controlled(TextField.State),
			// Its width in a row, and a key cap shown while empty (`/`, web only).
			width: option(O.FieldWidth, "auto"),
			shortcut: text,
			// The keyboard's return key (`p5-submit-label`); a search field submits on `search`.
			submitLabel: option(O.SubmitLabel, "search"),
			appearance: option(O.SearchFieldStyle, "field"),
			// The rest of the suggestion the value begins, drawn after the caret in a fainter ink while
			// the caret is at the end. Tab or the right arrow there raises `accept`; the screen sets the
			// value. Typing over it is the screen's to recompute.
			completion: text,
			// A pill before the value (a palette's scope, `Tabs`). Backspace in an empty field raises
			// `clearToken`. `tokenColor` is a brand's colour as data (`#FF0000`, a site's scope): the pill
			// fills with it and the renderer picks a legible ink.
			token: text,
			tokenColor: value(Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/))),
			// Its accessible name, when it is not the placeholder (a placeholder that changes with a scope).
			label: text,
			// The keys the screen takes, each raising `key` in place of the field's own handling
			// (moving a list's `current` row, picking it). Text input and the caret keep the rest.
			keys: value(Schema.Array(O.KeyChord)),
		},
		// `leading`: what stands in place of the search glyph (a screen's own, an Archive's box); `trailing`:
		// what stands at the field's end (what Tab would do, "Search YouTube ⇥").
		slots: ["leading", "trailing"],
		events: {
			change: TextField.ChangePayload,
			submit: TextField.ChangePayload,
			key: Schema.Struct({ chord: O.KeyChord }),
			accept: none,
			clearToken: none,
		},
		commands: ["focus", "blur", "select"],
	}),
	// One choice among options, or several (`multiple`), in one of the kit's looks: radio
	// rows, choice cards (`columns`), a segmented control, filter chips, or colour swatches.
	choiceGroup: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		props: {
			label: text,
			description: text,
			error: text,
			options: value(Schema.Array(Content.ChoiceOption)),
			selected: value(Schema.Array(Schema.String)),
			multiple: flag,
			appearance: option(O.ChoiceStyle, "list"),
			columns: option(O.ChoiceColumns, "1"),
			disabled: flag,
			// The label names the group for assistive tech only (a range picker, `pk0-choice-name`).
			labelHidden: flag,
		},
		events: { change: Schema.Struct({ selected: Schema.Array(Schema.String) }) },
	}),
	slider: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		props: {
			label: text,
			value: count,
			min: count,
			max: count,
			step: count,
			valueText: text,
			disabled: flag,
			// A live reading on the slider's own scale, drawn in the track in place of the fill, with the
			// thumb as its mark (a mic's level against the level that opens it): quiet below `value`, in
			// the success ink once it reaches it. A value, not a `count`: a count drops 0 from the wire,
			// and a silent mic must empty the track.
			level: value(Schema.Finite),
		},
		events: { change: Schema.Struct({ value: Schema.Finite }) },
	}),
	// The kit's date stack (`ui/date-picker.ts`, `date-field.ts`). `value`, `min` and `max`
	// are ISO text (`2026-11-26`, `09:30`, or both); the web draws segments and a calendar popover,
	// iOS the system picker.
	datePicker: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		props: {
			label: text,
			description: text,
			error: text,
			placeholder: text,
			value: text,
			min: text,
			max: text,
			granularity: option(O.DateGranularity, "date"),
			clearable: flag,
			disabled: flag,
		},
		events: { change: Schema.Struct({ value: Schema.NullOr(Schema.String) }) },
		commands: ["focus"],
	}),
	// A dashed target for files (custom emojis, imports): a press opens the picker, a drop
	// hands the files to `Files` and reports the count, as the composer's `files`.
	dropZone: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		props: {
			label: text,
			description: text,
			// The glyph over the label (`emoji-add` for custom emojis); else picked from `accept`.
			icon: value(O.IconName),
			accept: text,
			multiple: flag,
			disabled: flag,
			loading: flag,
		},
		events: {
			press: none,
			files: Schema.Struct({ count: Schema.Finite, transfer: Schema.optional(Schema.String) }),
		},
	}),
	composer: tag({
		group: "controls",
		web: "A2",
		ios: "S2",
		content: "none",
		props: {
			placeholder: text,
			value: controlled(TextField.State),
			disabled: flag,
			canSend: flag,
			suggestions: value(Schema.Array(Content.Suggestion)),
			activeSuggestion: text,
			context: value(Content.ComposerContext),
			emptyText: text,
			mentions: value(Schema.Array(Content.MentionName)),
		},
		slots: ["above", "actions"],
		events: {
			...textFieldEvents,
			trigger: Schema.Struct({
				kind: Schema.Literals(["@", "#", "/", ":"]),
				query: Schema.NullOr(Schema.String),
			}),
			key: Schema.Struct({ key: O.ComposerKey }),
			files: Schema.Struct({ count: Schema.Finite, transfer: Schema.optional(Schema.String) }),
			pressSuggestion: ids,
			editLast: none,
			cancelContext: none,
			hoverSuggestion: ids,
			escape: none,
			leave: none,
		},
		commands: ["focus", "blur", "select"],
	}),
} as const satisfies Readonly<Record<string, TagSpec>>
