// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * `/$orgSlug/my-settings/keybinds` (today's `page/my-settings/keybinds`, Discord's Keybinds): every
 * action's key, searchable, each rebindable one recorded with a press (`ShortcutRecorder`), reset or
 * unbound. The overrides are the app's (the `overrides` prop); every change goes to the app as
 * `SetKeybindings`, which stores it and applies it at once. Desktop only: a phone has no keyboard.
 */
import { Component, UiSchema } from "@effect/ui"
import { Hazel, TextField } from "@hazel/ui/vocabulary/index"
import { Schema } from "effect"
import { SetKeybindings } from "../../../app/requests"
import { type AppKeys, appKeymap, KEYMAP_CATEGORIES } from "../../../lib/keybindings/app-keymap"
import {
	comboLabel,
	comboSearchWords,
	isTypingSafe,
	KeyCombo,
	keyCaps,
	modifierCaps,
	parseCombo,
	Platform,
} from "../../../lib/keybindings/key-combo"
import { Overrides } from "../../../lib/keybindings/keymap"
import { SettingsPage } from "../../components"
import { Modifiers, ShortcutRecorder } from "../../ShortcutRecorder"

export const ActionId = appKeymap.ActionId
export type ActionId = typeof ActionId.Type
type AppAction = (typeof appKeymap.actions)[number]

/** What the last change did to other actions, shown under its row until the next change. */
export const Notice = Schema.Struct({
	actionId: ActionId,
	tone: Schema.Literals(["info", "warning"]),
	text: Schema.String,
})
export type Notice = typeof Notice.Type

export const KeybindsMessage = UiSchema.TaggedEnum({
	ChangedQuery: { payload: TextField.ChangePayload },
	PressedRecord: { actionId: ActionId },
	/** While recording: the modifiers now held (a press or release of one). */
	ChangedHeldModifiers: { modifiers: Modifiers },
	/** While recording: a key landed, with the modifiers held. */
	PressedCombo: { combo: KeyCombo },
	/** Escape, a press elsewhere, or the window losing focus. */
	CancelledRecording: {},
	PressedReset: { actionId: ActionId },
	PressedUnbind: { actionId: ActionId },
	PressedResetAll: {},
})
export type KeybindsMessage = typeof KeybindsMessage.Type
const M = KeybindsMessage

export const KeybindsModel = Schema.Struct({
	/** Filters the actions by label, description and key. */
	query: TextField.State,
	/** The action whose new key is being recorded: the next key press becomes it. */
	recording: Schema.NullOr(ActionId),
	/** The modifiers held while recording, shown live before the key lands. */
	held: Modifiers,
	notice: Schema.NullOr(Notice),
})
export type KeybindsModel = typeof KeybindsModel.Type

export const KeybindsProps = Schema.Struct({
	/** The user's overrides, as the app holds them. */
	overrides: Overrides,
	platform: Platform,
})
export type KeybindsProps = typeof KeybindsProps.Type

/**
 * The query as typed appears in the row's text or key label (`⌘K`, `Ctrl+K`), or each of its words
 * (split on spaces and `+`) starts a word of the row or a name of its keys: `cmd k`, `ctrl+shift`,
 * `esc`. A one-letter word only matches a key, so the `k` of `cmd k` is not the start of "keyboard".
 */
export const matches = (action: AppAction, query: string, keys: AppKeys, platform: Platform): boolean => {
	const needle = query.trim().toLowerCase()
	if (needle === "") return true
	const actionKeys = appKeymap.keysOf(keys, action.id)
	const text = [action.label, action.description, action.category].join(" ").toLowerCase()
	const labels = actionKeys.map((key) => comboLabel(key, platform).toLowerCase())
	if (text.includes(needle) || labels.some((label) => label.includes(needle))) return true
	const textWords = text.split(/\s+/)
	const keyWords = actionKeys.flatMap((key) => comboSearchWords(key, platform))
	return needle
		.split(/[\s+]+/)
		.filter((token) => token !== "")
		.every((token) =>
			[...token].length === 1
				? keyWords.includes(token)
				: [...textWords, ...keyWords].some((word) => word.startsWith(token)),
		)
}

const labels = (ids: ReadonlyArray<ActionId>) => ids.map((id) => `“${appKeymap.byId[id].label}”`).join(", ")

/** What a new key took from other actions, and what it may lose to. */
const noticeOf = (
	actionId: ActionId,
	key: KeyCombo,
	displaced: ReadonlyArray<ActionId>,
	shadows: ReadonlyArray<ActionId>,
	platform: Platform,
): Notice | null => {
	const label = comboLabel(key, platform)
	const removed = displaced.length > 0 ? `${label} was removed from ${labels(displaced)}.` : null
	if (shadows.length > 0) {
		const shadowed = `${removed === null ? label : "It"} is also ${labels(shadows)}, so it may not work there.`
		return { actionId, tone: "warning", text: removed === null ? shadowed : `${removed} ${shadowed}` }
	}
	return removed === null ? null : { actionId, tone: "info", text: removed }
}

/** Why a key on its own cannot be bound, in the platform's names for the modifiers. */
const needsModifierNotice = (actionId: ActionId, platform: Platform): Notice => ({
	actionId,
	tone: "warning",
	text:
		platform === "mac"
			? "Hold ⌘ or ⌃ too: on its own, or with ⌥ or ⇧, this key types, so it would fire while you type."
			: "Hold Ctrl too: on its own, or with Alt or Shift, this key types, so it would fire while you type.",
})

const stopped = (model: KeybindsModel, notice: Notice | null): KeybindsModel => ({
	...model,
	recording: null,
	held: [],
	notice,
})

const KeybindsDef = Hazel.component({
	name: "KeybindsPage",
	props: KeybindsProps,
	model: KeybindsModel,
	message: KeybindsMessage,
	// After Back nothing is recording (its window listeners went with the page).
	restore: (model) => ({ ...model, recording: null, held: [] }),
})

type H = Parameters<Parameters<typeof KeybindsDef.make>[0]["view"]>[0]
type Dollar = Component.Update<KeybindsModel, KeybindsMessage, never, KeybindsProps>

const save = ($: Dollar, model: KeybindsModel, overrides: Overrides) =>
	$.set(model).run(SetKeybindings.make({ overrides }))

const recorded = ($: Dollar, key: KeyCombo) => {
	const actionId = $.model.recording
	const { platform, overrides } = $.props
	if (actionId === null) return $.model
	// Keep listening, so the next press can add the modifier.
	if (!isTypingSafe(key))
		return $.evolve({
			// The modifiers are still down; the recorder sends no repeat to show them again.
			held: [...(parseCombo(key)?.modifiers ?? [])],
			notice: needsModifierNotice(actionId, platform),
		})
	const assigned = appKeymap.assign(overrides, actionId, key, platform)
	return save(
		$,
		stopped($.model, noticeOf(actionId, key, assigned.displaced, assigned.shadows, platform)),
		assigned.overrides,
	)
}

const noticeText = (h: H, notice: Notice) =>
	// HAZEL-GAP(p4-row-notice): today's line sits inside the row under its label, a warning glyph first.
	h.text
		.key(`${notice.actionId}:notice`)
		.role("caption")
		.tone(notice.tone === "warning" ? "warning" : "muted")
		.children(notice.text)

const editableItem = (h: H, model: KeybindsModel, action: AppAction, keys: AppKeys) => {
	const { platform, overrides } = h.props
	const isRecording = model.recording === action.id
	const key = keys[action.id]
	// Changed: overridden, or its default lost to another action's override (Reset takes it back).
	const isOverridden = appKeymap.isOverridden(overrides, action.id)
	const isChanged = isOverridden || key !== action.defaultKey
	const defaultLabel = action.defaultKey === null ? "none" : comboLabel(action.defaultKey, platform)
	return h.item
		.key(action.id)
		.title(action.label)
		.subtitle(action.description)
		.selected(isRecording)
		.trailing(
			h.stack
				.axis("horizontal")
				.align("center")
				.density("compact")
				.children(
					isOverridden ? h.badge.label("Custom").tone("accent").size("small") : null,
					ShortcutRecorder(h, {
						key: `${action.id}:recorder`,
						label: isRecording
							? `Recording a new key for ${action.label}. Press Escape to cancel.`
							: `${action.label}: ${key === null ? "not set" : comboLabel(key, platform)}. Press to change.`,
						caps: key === null ? [] : keyCaps(key, platform),
						recording: isRecording,
						held: isRecording ? modifierCaps(new Set(model.held), platform) : [],
						platform,
						onPress: M.PressedRecord({ actionId: action.id }),
						onHeld: (modifiers) => M.ChangedHeldModifiers({ modifiers }),
						onCombo: (combo) => M.PressedCombo({ combo }),
						onCancel: M.CancelledRecording(),
					}),
					isChanged
						? h.button
								.label(`Reset to default (${defaultLabel})`)
								.icon("refresh")
								.iconOnly()
								.variant("ghost")
								.size("small")
								.on("press", M.PressedReset({ actionId: action.id }))
						: null,
				),
		)
		.actions(
			key === null
				? null
				: h.button
						.label("Remove keybind")
						.icon("close")
						.iconOnly()
						.variant("ghost")
						.size("small")
						.on("press", M.PressedUnbind({ actionId: action.id })),
		)
}

/** A built-in key: listed so you know it is taken, not changeable. */
const fixedItem = (h: H, action: AppAction, keys: AppKeys) =>
	h.item
		.key(action.id)
		.title(action.label)
		.subtitle(action.description)
		.trailing(
			h.stack
				.axis("horizontal")
				.align("center")
				.density("compact")
				.children(
					...appKeymap
						.keysOf(keys, action.id)
						.flatMap((key) =>
							keyCaps(key, h.props.platform).map((cap) => h.text.role("kbd").children(cap)),
						),
					h.icon.name("lock"),
				),
		)

const section = (
	h: H,
	model: KeybindsModel,
	category: string,
	actions: ReadonlyArray<AppAction>,
	keys: AppKeys,
) => {
	const isFixed = actions.every((action) => !action.rebindable)
	const notice = model.notice
	return h.stack
		.key(category)
		.density("compact")
		.children(
			h.stack
				.axis("horizontal")
				.align("center")
				.children(
					h.text.role("overline").tone("muted").children(category),
					h.spacer,
					isFixed ? h.text.role("caption").tone("muted").children("Built in") : null,
				),
			h.frame
				.surface("flush")
				.children(
					...actions.flatMap((action) => [
						action.rebindable ? editableItem(h, model, action, keys) : fixedItem(h, action, keys),
						notice !== null && notice.actionId === action.id ? noticeText(h, notice) : null,
					]),
				),
		)
}

export const KeybindsPage = KeybindsDef.make({
	init: () => ({ query: TextField.empty, recording: null, held: [], notice: null }),
	update: {
		ChangedQuery: ($, { payload }) => $.evolve({ query: (query) => TextField.changed(query, payload) }),
		PressedRecord: ($, { actionId }) =>
			appKeymap.byId[actionId].rebindable
				? $.evolve({
						// A second press on the recording row stops it.
						recording: $.model.recording === actionId ? null : actionId,
						held: [],
						notice: null,
					})
				: $.model,
		ChangedHeldModifiers: ($, { modifiers }) =>
			$.model.recording === null ? $.model : $.evolve({ held: modifiers }),
		PressedCombo: ($, { combo }) => recorded($, combo),
		// While recording, the only notice is a refused key's, which means nothing once it stops.
		CancelledRecording: ($) => stopped($.model, $.model.recording === null ? $.model.notice : null),
		PressedReset: ($, { actionId }) => {
			const { overrides, platform } = $.props
			const reset = appKeymap.reset(overrides, actionId, platform)
			const key = appKeymap.byId[actionId].defaultKey
			return save(
				$,
				stopped(
					$.model,
					key === null ? null : noticeOf(actionId, key, reset.displaced, [], platform),
				),
				reset.overrides,
			)
		},
		PressedUnbind: ($, { actionId }) =>
			save($, stopped($.model, null), appKeymap.unbind($.props.overrides, actionId)),
		PressedResetAll: ($) => save($, stopped($.model, null), {}),
	},
	view: (h, model) => {
		const { overrides, platform } = h.props
		const keys = appKeymap.resolve(overrides, platform)
		const customized = Object.keys(overrides).length
		const sections = KEYMAP_CATEGORIES.flatMap((category) => {
			const actions = appKeymap.actions.filter(
				(action) => action.category === category && matches(action, model.query.text, keys, platform),
			)
			return actions.length === 0 ? [] : [section(h, model, category, actions, keys)]
		})
		return SettingsPage(
			h,
			{
				id: "my-settings-keybinds",
				title: "Keybinds",
				subtitle: "Press a shortcut to record a new one. Changes apply right away, on this device.",
			},
			h.stack
				.axis("horizontal")
				.align("center")
				.wrap()
				.children(
					h.searchField
						.placeholder("Search shortcuts")
						.width("regular")
						.value(model.query)
						.on("change", (payload) => M.ChangedQuery({ payload })),
					h.spacer,
					h.text
						.role("caption")
						.tone("muted")
						.children(customized === 0 ? "All defaults" : `${customized} customized`),
					h.button
						.label("Reset all")
						.variant("outline")
						.size("small")
						.disabled(customized === 0)
						.on("press", M.PressedResetAll()),
				),
			...(sections.length === 0
				? [h.emptyState.title(`No shortcuts match “${model.query.text.trim()}”.`)]
				: sections),
		)
	},
})
