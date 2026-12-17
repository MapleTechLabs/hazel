/**
 * The call's full view on the web (`@hazel/shared-screens/voice/VoiceStage`): beside the chat
 * panel the web draws (`call-chat-panel.ts`, loaded with the channel page's chunk), with the call's
 * pictures drawn from this browser's tracks (`video-extension.ts`), and the rules the shell wraps
 * it in (`root/app.ts`).
 */
import { Component } from "@effect/ui"
import { makeVoiceStage } from "@hazel/shared-screens/voice/VoiceStage"
// The tiles' pictures draw through this web extension.
import "./video-extension"

export const VoiceStage = makeVoiceStage(
	Component.lazy("CallChatPanel", () =>
		import("./call-chat-panel").then((module) => module.WebCallChatPanel),
	),
)

/**
 * For the element the shell wraps the call's panel, bar or view in: with no call the component draws
 * an empty stack, and this hides the wrapper (its padding, its border) until there is one. Whole
 * literal: Tailwind reads the web's source, not the shared screens'.
 */
export const VOICE_SLOT_EMPTY = "has-[>[data-ts=stack]:empty]:hidden"

/** What the shell names the element it wraps the view in (`root/app.ts`); the rules below say it. */
export const VOICE_STAGE_SLOT = "voice-stage"
/**
 * For the main column the view is drawn over, on a wide screen: while the view is drawn, the page
 * beside it is out of reach as well as out of sight (not a Tab stop, not read out). `invisible`,
 * not removed: the page keeps its scroll and its draft. Whole literals: Tailwind reads the source.
 */
export const PAGE_UNDER_VOICE_STAGE =
	"[&:has(>[data-slot=voice-stage]_[data-ts=callStage])>:not([data-slot=voice-stage])]:invisible"
/**
 * For a phone's shell, where the view is the whole screen: the shell's first child (its column: the
 * bars and the page) is out of reach meanwhile; what is over the view (toasts, a sheet) is not.
 */
export const SHELL_UNDER_VOICE_STAGE =
	"[&:has(>[data-slot=voice-stage]_[data-ts=callStage])>:first-child]:invisible"
// HAZEL-GAP(p4-channel-column): as the channel page's frame (`native-pages.ts` `CHANNEL_FRAME`), no
// primitive fills a column: the split fills the slot, the tiles take what the chat leaves, and the
// chat's list sits over its composer. Whole literals: Tailwind reads the source.
/** For the element the shell wraps the view in: the call and its chat side by side. */
export const CALL_CHAT_FRAME = [
	"[&>[data-ts=splitView]]:h-full",
	"[&>[data-ts=splitView]>[data-ts=callStage]]:min-w-0 [&>[data-ts=splitView]>[data-ts=callStage]]:flex-1",
	// The tiles keep room for a gallery's column beside the chat.
	"md:[&>[data-ts=splitView]>[data-ts-slot=detail]]:shrink-0! md:[&>[data-ts=splitView]>[data-ts-slot=detail]]:max-w-[calc(100%-360px)]! [&>[data-ts=splitView]>[data-ts-slot=detail]]:bg-bg",
	"[&_[data-ts-key=call-chat]]:h-full [&_[data-ts-key=call-chat]]:min-h-0 [&_[data-ts-key=call-chat]>[data-ts]]:min-h-0 [&_[data-ts-key=call-chat]>[data-ts]]:flex-1",
	"[&_[data-ts-key=thread-panel]]:h-full [&_[data-ts-key=thread-panel]]:min-h-0",
	"[&_[data-ts-key=thread-panel]>[data-ts-part=content]]:flex [&_[data-ts-key=thread-panel]>[data-ts-part=content]]:min-h-0 [&_[data-ts-key=thread-panel]>[data-ts-part=content]]:flex-1 [&_[data-ts-key=thread-panel]>[data-ts-part=content]]:flex-col",
	"[&_[data-ts-key=thread-list]]:min-h-0 [&_[data-ts-key=thread-list]]:flex-1 [&_[data-ts-key=thread-list]]:overflow-hidden",
	"[&_[data-ts-key=thread-list]>[data-ts]]:min-h-0 [&_[data-ts-key=thread-list]>[data-ts]]:flex-1",
	"[&_[data-ts-key=thread-composer]]:relative [&_[data-ts-key=thread-composer]]:shrink-0 [&_[data-ts-key=thread-composer]]:px-4! [&_[data-ts-key=thread-composer]]:pt-2.5! [&_[data-ts-key=thread-composer]]:pb-4!",
].join(" ")
