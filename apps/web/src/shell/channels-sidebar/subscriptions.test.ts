// @vitest-environment jsdom
/**
 * The root's channel data over the real collections and queries (the app's client on
 * the offline fixture's server): Alt+Arrow's order is whole without a query over the organization's users.
 */
import { Effect, Fiber, Stream } from "effect"
import { afterAll, expect, test, vi } from "vitest"
import { adaUserId, channelRows, orgId } from "../../../../ios/fixture/snapshot"
import { fixtureFetch, makeFixtureWebSocket } from "../../../../ios/fixture/fixture-socket"
import { clientData } from "~/db/client"
import * as ChannelData from "../channels-sidebar"
import { navigationOrder } from "./navigation"

// The web platform reads both when it first connects: the app's own client, on the fixture's server.
vi.stubGlobal("fetch", fixtureFetch)
vi.stubGlobal("WebSocket", makeFixtureWebSocket())
afterAll(() => {
	clientData.closeSync()
	vi.unstubAllGlobals()
})

test("lists the DMs from the user's own memberships, and holds the users open without a query over them", async () => {
	const session = Effect.runFork(Stream.runDrain(clientData.syncSession(adaUserId)))
	let model = ChannelData.setContext(ChannelData.init(), {
		organizationId: orgId,
		currentUserId: adaUserId,
	})
	// What the chat section subscribes to for this user, at the first model.
	const fibers = ChannelData.subscriptions(model, true).map((entry) =>
		Effect.runFork(
			entry.stream.pipe(
				Stream.runForEach((message) =>
					Effect.sync(() => {
						model = ChannelData.update(model, message)
					}),
				),
			),
		),
	)
	const dms = channelRows.filter((channel) => channel.type === "single" || channel.type === "direct")
	expect(dms.length).toBeGreaterThan(0)
	await vi.waitFor(() =>
		expect(navigationOrder(model)).toEqual(expect.arrayContaining(dms.map((channel) => channel.id))),
	)
	// Open for the notification sinks, by the one subscription that holds it: no join over the members.
	const { userCollection } = clientData.collections
	await vi.waitFor(() => expect(userCollection.status).toBe("ready"))
	expect(userCollection.get(adaUserId)).toBeDefined()
	expect(userCollection.subscriberCount).toBe(1)
	await Effect.runPromise(Fiber.interruptAll([...fibers, session]))
})
