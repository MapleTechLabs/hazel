// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The call's chat in the real shell (`test/real-shell.ts`): #general's call has its card and its
 * card's thread, made while every thread was called "Thread". Chat opens it beside the call, which
 * stays in view; pressed again, it closes. With `VITE_VOICE_SHOTS=<dir>` it writes what a PR shows
 * (`VITE_CALL_CHAT_SHOTS`: `light`, `dark`, `phone`, or `empty` for a chat nobody has written in).
 */
import { derivedThreadChannelId } from "@hazel/domain/thread-id"
import { MessageId } from "@hazel/schema"
import { describe, expect, it } from "vitest"
import {
	channelMemberRows,
	channelRows,
	generalMessageRows,
	orgId,
	snapshotFor,
	userRows,
} from "../../../ios/fixture/snapshot"
import {
	currentUser,
	generalChannelId,
	inBrowser,
	join,
	person,
	picture,
	pressRow,
	publish,
	AppRequest,
	script,
	settle,
	shoot,
	stage,
	start,
	until,
	useRealShell,
} from "../test/real-shell"

useRealShell()

const CARD_ID = "00000000-0000-4000-8000-0000000c0001"
const NOW = Date.now()
const grace = userRows[1]
const card = generalMessageRows.at(-1)
/** An empty channel's tables: the thread's own source starts from them. */
const emptyChannel = channelRows.find((channel) => channel.id !== generalChannelId)

/** The rows #general and the call's chat serve; the chat's id is derived from the card, as the app's. */
const callSnapshot =
	(THREAD_ID: string, isEmpty: boolean): Parameters<typeof start>[1]["snapshot"] =>
	(kind, sourceId) => {
		if (
			kind === "channel" &&
			sourceId === generalChannelId &&
			card !== undefined &&
			grace !== undefined
		) {
			const tables = snapshotFor(kind, sourceId) ?? {}
			const startedAt = new Date(NOW - 12 * 60_000).toISOString()
			return {
				...tables,
				messages: [
					...(tables.messages ?? []),
					{
						...card,
						id: CARD_ID,
						authorId: grace.id,
						content: "Started a call",
						threadChannelId: THREAD_ID,
						replyToMessageId: null,
						embeds: null,
						createdAt: startedAt,
						updatedAt: null,
					},
				],
				voice_calls: [
					{
						id: CARD_ID,
						channelId: generalChannelId,
						startedBy: grace.id,
						startedAt,
						endedAt: null,
						presentIds: [grace.id, currentUser.id],
						joinedIds: [grace.id, currentUser.id],
					},
				],
			}
		}
		if (
			kind === "channel" &&
			sourceId === THREAD_ID &&
			card !== undefined &&
			emptyChannel !== undefined
		) {
			const tables = snapshotFor(kind, emptyChannel.id) ?? {}
			const written = [
				[1, "Sharing the plan now, can everyone see it?"],
				[0, "Yes, all good here"],
				[2, "Link to the doc: plan.hazel.app/q3"],
			] as const
			const replies = isEmpty ? [] : written
			return {
				...tables,
				messages: replies.map(([who, content], index) => ({
					...card,
					id: `00000000-0000-4000-8000-0000000c01${String(index).padStart(2, "0")}`,
					channelId: THREAD_ID,
					authorId: userRows[who]?.id ?? card.authorId,
					content,
					threadChannelId: null,
					replyToMessageId: null,
					embeds: null,
					createdAt: new Date(NOW - (8 - index * 2) * 60_000).toISOString(),
					updatedAt: null,
				})),
			}
		}
		return snapshotFor(kind, sourceId)
	}

const [template] = channelRows
const [membership] = channelMemberRows

describe.runIf(inBrowser)("the call's chat in the real shell", () => {
	const ada = person(currentUser.id, "Ada Lovelace", { isSelf: true })
	const gracePeer = person(grace?.id ?? "grace", "Grace Hopper", { isSpeaking: true })

	it("opens beside the call, named Call chat, and closes again", { timeout: 90_000 }, async () => {
		const shots = (import.meta.env.VITE_CALL_CHAT_SHOTS ?? "light") as
			| "light"
			| "dark"
			| "phone"
			| "empty"
		const THREAD_ID = await derivedThreadChannelId(MessageId.make(CARD_ID))
		await start(`/hazel/chat/${generalChannelId}`, {
			phone: shots === "phone",
			dark: shots === "dark",
			snapshot: callSnapshot(THREAD_ID, shots === "empty"),
			seed: (server) => {
				if (template === undefined || membership === undefined) return
				server.write("org", orgId, "channels", [
					{
						...template,
						id: THREAD_ID,
						name: "Thread",
						type: "thread",
						parentChannelId: generalChannelId,
						sectionId: null,
					},
				])
				server.write("org", orgId, "channel_members", [
					{ ...membership, id: "00000000-0000-4000-8000-0000000c0003", channelId: THREAD_ID },
				])
			},
		})
		// The call's card has synced: what Chat finds the chat by.
		await until("the call's card", () =>
			(document.body.textContent ?? "").includes("Call in progress") ? true : null,
		)
		const peers = [
			{ ...ada, cameraTrack: picture("#364fc7", "#5f3dc4", "Ada") },
			{ ...gracePeer, cameraTrack: picture("#2b8a3e", "#0b7285", "Grace") },
			person("linus", "Linus Torvalds", { isMuted: true }),
		]
		if (shots === "phone") {
			// A phone joins from the channel's header (here the request it sends), and opens the call
			// from its bar.
			const before = script.sessions
			publish({
				_tag: "AppRequest",
				request: AppRequest.JoinVoice({ channelId: generalChannelId, name: "general" }),
			})
			await until("the session to start", () => script.sessions > before)
			script.emit({ _tag: "Connected", peers })
			const open = await until("the phone's call bar", () =>
				document.querySelector<HTMLButtonElement>('button[aria-label="Open call"]'),
			)
			open.click()
		} else {
			await join(peers)
			await pressRow("in a call")
		}
		await until("the call in full", () => stage())

		const chat = await until("the header's Chat", () =>
			stage()?.querySelector<HTMLElement>('[aria-label="Open the call\'s chat"]'),
		)
		chat.click()
		const panel = await until("the call's chat", () =>
			document.querySelector<HTMLElement>("[data-slot=voice-stage] [data-hz-key=thread-panel]"),
		)
		// Nobody has written: the chat says so. Else it starts at its first message.
		await until("its messages", () =>
			(panel.textContent ?? "").includes(shots === "empty" ? "No messages yet" : "Link to the doc")
				? true
				: null,
		)
		// Beside the call, which stays in view, on the page it was opened from.
		expect(stage()).not.toBeNull()
		expect(location.pathname).toBe(`/hazel/chat/${generalChannelId}`)
		expect(panel.textContent).toContain("Call chat")
		expect(panel.querySelector('[aria-label="Generate thread name"]')).toBeNull()
		// The call is beside it: its card does not lead the chat, and the bar only closes it.
		expect(panel.textContent).not.toContain("Call in progress")
		expect(panel.textContent).not.toContain("replies")
		expect(panel.querySelector('[aria-label="Open in full view"]')).toBeNull()
		expect(panel.querySelector('[aria-label="Close call chat"]')).not.toBeNull()
		// One bar across the call and its chat: both headers end on the same line.
		const stageBar = stage()?.querySelector<HTMLElement>(':scope > [data-hz-slot="header"]')
		const chatBar = panel.querySelector<HTMLElement>(':scope > [data-hz-part="header"]')
		if (shots !== "phone")
			expect(stageBar?.getBoundingClientRect().bottom).toBe(chatBar?.getBoundingClientRect().bottom)
		await shoot(`after-${shots}`)

		// Pressed again, it closes; the call is still there.
		stage()?.querySelector<HTMLElement>('[aria-label="Close the call\'s chat"]')?.click()
		await settle(200)
		expect(document.querySelector("[data-slot=voice-stage] [data-hz-key=thread-panel]")).toBeNull()
		expect(stage()).not.toBeNull()
	})
})
