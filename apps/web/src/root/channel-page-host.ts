/**
 * The browser's `ChannelPageHost` (`@hazel/shared-screens/chat/pages/channel/host`): Discord's channel
 * shortcuts on the user's keys, typing and pasting outside any field, the window's focus, files
 * dragged over the page, and the thread panel's width in storage.
 */
import {
	CHANNEL_ACTIONS,
	type ChannelActionId,
	type ChannelHotkey,
	type ChannelKeys,
	ChannelPageHost,
	type GlobalInput,
} from "@hazel/shared-screens/chat/pages/channel/host"
import { Effect, Layer, Option, Queue, Schema, Stream } from "effect"
import {
	streamFromEventFilterMapPreventDefault,
	streamFromKeyBindings,
	streamFromMediaQuery,
} from "~/lib/dom-streams"
import { appKeymap } from "~/lib/keybindings/app-keymap"
import { readStored, writeStored } from "../data/storage"
import { clipboardFiles } from "../editor/file-types"
import { isInAssistantPanel } from "./assistant-context"
import { windowFocus } from "../platform/presence/activity"
import { holdFiles } from "./composer"

interface ChannelBinding {
	readonly action: ChannelHotkey
	/** Also from the composer and other fields (the Mod combos, the page keys). */
	readonly whileTyping: boolean
	/** Still bound while one of the page's dialogs (the viewer) holds the keyboard. */
	readonly inDialogs: boolean
}

/** Each keymap action the page binds, and how. */
const CHANNEL_BINDINGS = {
	"channel.emojiPicker": { action: "EmojiPicker", whileTyping: true, inDialogs: true },
	"channel.gifPicker": { action: "GifPicker", whileTyping: true, inDialogs: true },
	"channel.upload": { action: "Upload", whileTyping: true, inDialogs: false },
	"channel.pins": { action: "Pins", whileTyping: true, inDialogs: true },
	"channel.scrollUp": { action: "ScrollUp", whileTyping: true, inDialogs: false },
	"channel.scrollDown": { action: "ScrollDown", whileTyping: true, inDialogs: false },
	// Escape in the composer reaches the draft first; with nothing to cancel it marks read there.
	"channel.markRead": { action: "MarkRead", whileTyping: false, inDialogs: false },
} as const satisfies Record<ChannelActionId, ChannelBinding>

/**
 * The page's shortcuts. The Mod combos and the page keys work while typing in the composer (the
 * editor leaves them alone). Keys pressed inside the AI panel are the panel's.
 */
export const channelHotkeysStream = (
	keys: ChannelKeys,
	isDialogOpen: boolean,
): Stream.Stream<ChannelHotkey> =>
	streamFromKeyBindings<ChannelHotkey | null>({
		bindings: appKeymap.bindings(keys, CHANNEL_ACTIONS, (id) => {
			const { action, whileTyping, inDialogs } = CHANNEL_BINDINGS[id]
			return {
				whileTyping: whileTyping ? "Allow" : "Suppress",
				isEnabled: inDialogs || !isDialogOpen,
				preventDefault: false,
				mapEvent: (event: KeyboardEvent) => {
					if (isInAssistantPanel(event.target)) return null
					// Escape is only noticed: whatever else listens for it still gets it.
					if (action !== "MarkRead") event.preventDefault()
					return action
				},
			}
		}),
	}).pipe(Stream.filter((action): action is ChannelHotkey => action !== null))

/**
 * A field, or anything inside a dialog, a menu or a widget that reads letters itself (a native
 * select's and a listbox's type-ahead, a grid's cells): its keys are its own.
 */
const isOwnedTarget = (target: EventTarget | null) =>
	target instanceof HTMLElement &&
	(target.tagName === "INPUT" ||
		target.tagName === "TEXTAREA" ||
		target.tagName === "SELECT" ||
		target.isContentEditable ||
		target.contentEditable === "true" ||
		target.closest("dialog, [role=dialog], [role=menu], [role=listbox], [role=grid], [data-ai-panel]") !==
			null)

/**
 * What Space presses or toggles: the native controls, their ARIA roles, and anything in the tab
 * order. Not every `[role]`: a focused message (an `article` in the list's `log`) still types.
 */
const SPACE_CONTROLS = [
	"button",
	"a[href]",
	"summary",
	"[role=button]",
	"[role=link]",
	"[role=checkbox]",
	"[role=switch]",
	"[role=radio]",
	"[role=tab]",
	'[tabindex]:not([tabindex="-1"])',
].join(", ")

/** Space on a focused control is that control's: taking it over would cancel its click. */
const isSpaceOnControl = (event: KeyboardEvent) =>
	event.key === " " && event.target instanceof Element && event.target.closest(SPACE_CONTROLS) !== null

/** Printable keys typed outside inputs and editables (`useGlobalKeyboardFocus`); the key is taken over. */
export const globalTypingStream: Stream.Stream<GlobalInput> = streamFromEventFilterMapPreventDefault({
	target: () => document,
	type: "keydown",
	// A key something already handled (a focused message's own keys) is not typing.
	filterMapEvent: (event) =>
		event.defaultPrevented ||
		isOwnedTarget(event.target) ||
		isSpaceOnControl(event) ||
		event.ctrlKey ||
		event.altKey ||
		event.metaKey ||
		event.key.length !== 1
			? Option.none()
			: Option.some<GlobalInput>({ _tag: "Text", text: event.key }),
})

/** Pastes made outside inputs and editables go to the composer, as typing does: files attach, text is pasted. */
export const globalPasteStream: Stream.Stream<GlobalInput> = streamFromEventFilterMapPreventDefault({
	target: () => document,
	type: "paste",
	filterMapEvent: (event) => {
		const data = event.clipboardData
		if (event.defaultPrevented || isOwnedTarget(event.target) || data === null) return Option.none()
		const files = clipboardFiles(data)
		if (files.length > 0) return Option.some<GlobalInput>({ _tag: "Files", files: holdFiles(files) })
		const text = data.getData("text/plain")
		return text === "" ? Option.none() : Option.some<GlobalInput>({ _tag: "Text", text })
	},
})

/** Files dragged anywhere over the page, as today's `useDragDetection` counts them. */
export const dragging = Stream.callback<boolean>((queue) =>
	Effect.acquireRelease(
		Effect.sync(() => {
			let depth = 0
			const report = () => Queue.offerUnsafe(queue, depth > 0)
			const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false
			const enter = (event: DragEvent) => {
				if (!carriesFiles(event)) return
				depth++
				report()
			}
			const leave = () => {
				depth = Math.max(0, depth - 1)
				report()
			}
			const reset = () => {
				depth = 0
				report()
			}
			document.addEventListener("dragenter", enter)
			document.addEventListener("dragleave", leave)
			document.addEventListener("drop", reset)
			document.addEventListener("dragend", reset)
			return () => {
				document.removeEventListener("dragenter", enter)
				document.removeEventListener("dragleave", leave)
				document.removeEventListener("drop", reset)
				document.removeEventListener("dragend", reset)
			}
		}),
		(stop) => Effect.sync(stop),
	).pipe(Effect.andThen(Effect.never)),
)

const THREAD_WIDTH_KEY = "hazel-thread-panel-width"
const StoredWidth = Schema.toCodecJson(Schema.Finite)

export const channelPageHostWeb = Layer.succeed(
	ChannelPageHost,
	ChannelPageHost.of({
		hotkeys: channelHotkeysStream,
		typing: Stream.merge(globalTypingStream, globalPasteStream),
		windowFocus,
		dragging,
		readThreadWidth: Effect.map(readStored(THREAD_WIDTH_KEY, StoredWidth), Option.getOrNull),
		// Best effort: a full or blocked store only forgets the width.
		saveThreadWidth: (width) => Effect.ignore(writeStored(THREAD_WIDTH_KEY, StoredWidth, width)),
		viewsVideo: true,
		// The web's panel is beside the messages (a wide window's layout).
		// Under 48rem the split view's panel covers the messages (`splitView.ts`); wider, it sits beside them.
		panelCoversPage: streamFromMediaQuery("(width < 48rem)"),
	}),
)
