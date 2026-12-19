// The packaged smoke replaces the backend and voice transport. The renderer, controls,
// subscriptions, request routing, Tauri plugins and popup window are production code.
import { Renderer } from "@effect/ui"
import { ClientData } from "@hazel/client-data"
import { ChannelId, UserId, OrganizationId } from "@hazel/schema"
import { appRequestsLayer } from "@hazel/shared-screens/app/requests"
import { IncomingCall } from "@hazel/shared-screens/voice/IncomingCall"
import { CallHost, quietCallHost } from "@hazel/shared-screens/voice/host"
import * as WebHost from "@hazel/ui/web/host"
import "@hazel/ui/tokens.css"
import { Effect, Fiber, Layer, Stream } from "effect"
import { callPopupActions } from "../src/platform/call-popup"
import { layoutHotkeys, layoutKeysOf } from "../src/overlay/hotkeys"
import { appKeymap } from "../src/core/lib/keybindings/app-keymap"
import { combo } from "../src/core/lib/keybindings/key-combo"
import { getTauriEvent } from "../src/platform/tauri"

const observations = document.createElement("output")
document.body.append(observations)
function record(event: string) {
	observations.append(document.createTextNode(event + "\n"))
}
const channelId = ChannelId.make("00000000-0000-4000-8000-0000000000d1")
const props = {
	organizationId: OrganizationId.make("00000000-0000-4000-8000-0000000000cc"),
	userId: UserId.make("00000000-0000-4000-8000-00000000000e"),
	orgSlug: "hazel",
	soundEnabled: false,
	soundVolume: 0,
	ringsElsewhere: false,
}

let stop = () => {}
function offer(refuse: boolean) {
	stop()
	// The test subscription emits a single synthetic DM row with the same shape as liveQuery.
	const data = {
		liveQueryStream: (_query: unknown, deliver: (rows: unknown[]) => unknown) =>
			Stream.succeed(
				deliver([
					{
						participant: {
							channelId,
							userId: UserId.make("00000000-0000-4000-8000-00000000000a"),
							joinedAt: new Date(Date.now() - 200),
						},
						channel: { type: "single", name: "" },
						user: { firstName: "Test", lastName: "caller", avatarUrl: null },
					},
				]),
			),
	} as unknown as ClientData["Service"]
	const commands: string[] = []
	const services = Layer.mergeAll(
		Layer.succeed(ClientData, data),
		appRequestsLayer((request) => {
			if (
				request._tag === "JoinVoice" &&
				request.channelId === channelId &&
				request.name === "Test caller"
			)
				commands.push("join")
			else if (request._tag === "Navigate" && request.href.includes(channelId))
				commands.push("navigate")
			else record("unexpected")
			if (commands.length === 2 && commands.includes("join") && commands.includes("navigate"))
				record("joined")
			if (commands.length > 2) record("duplicate")
		}),
		Layer.succeed(
			CallHost,
			CallHost.of({
				...quietCallHost,
				ringWindow: (caller) => {
					// Force rejection by the Rust command's token validation.
					const generate = crypto.randomUUID
					if (refuse) crypto.randomUUID = () => "bad" as ReturnType<Crypto["randomUUID"]>
					return callPopupActions(caller).pipe(
						Stream.tap((action) =>
							Effect.sync(() => {
								crypto.randomUUID = generate
								record(action)
							}),
						),
						Stream.ensuring(
							Effect.sync(() => {
								crypto.randomUUID = generate
							}),
						),
					)
				},
			}),
		),
	)
	const element = document.createElement("div")
	document.body.append(element)
	const fiber = Effect.runFork(
		Layer.launch(
			Layer.effectDiscard(Renderer.mount(IncomingCall, props, element) as Effect.Effect<unknown>).pipe(
				Layer.provide(services),
				Layer.provide(WebHost.layer()),
			),
		),
	)
	stop = () => {
		Effect.runFork(Fiber.interrupt(fiber))
		element.remove()
	}
}
for (const label of ["Refuse", "Ring"]) {
	const button = document.createElement("button")
	button.textContent = label
	button.onclick = () => offer(label === "Refuse")
	document.body.append(button)
}
async function bindKeys() {
	const events = getTauriEvent()
	if (!events) throw new Error("Missing desktop event plugin")
	for (const name of ["menu-new-channel", "menu-invite"]) await events.listen(name, () => record(name))
	const overrides = { "channel.create": combo("Mod+Alt+Y"), "invite.email": null }
	const keys = layoutKeysOf(appKeymap.resolve(overrides, "mac"))
	Effect.runFork(
		layoutHotkeys((id) => id, keys).pipe(Stream.runForEach((id) => Effect.sync(() => record(id)))),
	)
	record("installed")
	document.title = "Shell listeners ready"
}
void bindKeys()
