/**
 * The call on the web: the shared call (`@hazel/shared-screens/voice`) on LiveKit's JS SDK
 * (`livekit/session.ts`) and the browser (`host.ts`), and the ring on the app's data.
 */
import { Component } from "@effect/ui"
import { ClientData } from "@hazel/client-data"
import { voiceCallLayer } from "@hazel/shared-screens/voice/call-commands"
import { IncomingCall } from "@hazel/shared-screens/voice/IncomingCall"
import { Layer } from "effect"
import { clientData } from "~/db/client"
import { webCallHostLayer } from "./host"
import { liveKitMediaLayer } from "./livekit/session"

/** The call's Commands, on the app's RPC client, LiveKit's media and this browser. */
export const webVoiceCallLayer = voiceCallLayer.pipe(
	Layer.provideMerge(Layer.mergeAll(liveKitMediaLayer, webCallHostLayer)),
)

/** The ring, on the app's one data instance (the root provides none: each page gets its own). */
export const WebIncomingCall = Component.provide(IncomingCall, Layer.succeed(ClientData, clientData))
