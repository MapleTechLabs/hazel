import { describe, expect, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import {
	closeSocket,
	echoedProtocol,
	frameDecoder,
	readAttachment,
	sendText,
	writeAttachment,
} from "./socket.ts"

const throwing = {
	send: () => {
		throw new Error("closing")
	},
	close: () => {
		throw new Error("closed")
	},
	serializeAttachment: () => {
		throw new Error("closing")
	},
}

describe("socket", () => {
	it("sends, closes and writes the attachment without throwing on a closing socket", () => {
		expect(sendText(throwing, "x")).toBe(false)
		expect(writeAttachment(throwing, { v: 1 })).toBe(false)
		expect(() => closeSocket(throwing, 1000, "closed")).not.toThrow()
		const sent: Array<string> = []
		expect(sendText({ send: (text) => sent.push(text) }, "y")).toBe(true)
		expect(sent).toEqual(["y"])
	})

	it("decodes JSON frames, text or binary, and rejects the rest", () => {
		const decode = frameDecoder(Schema.Struct({ _tag: Schema.Literal("Ping") }))
		expect(decode('{"_tag":"Ping"}')).toEqual(Option.some({ _tag: "Ping" }))
		expect(decode(new TextEncoder().encode('{"_tag":"Ping"}').buffer as ArrayBuffer)).toEqual(
			Option.some({ _tag: "Ping" }),
		)
		expect(Option.isNone(decode("{not json"))).toBe(true)
		expect(Option.isNone(decode('{"_tag":"Pong"}'))).toBe(true)
	})

	it("echoes the protocol only when the client offered it", () => {
		const offered = new Request("https://x", { headers: { "Sec-WebSocket-Protocol": "hazel.v1, tok" } })
		expect(echoedProtocol(offered, "hazel.v1")).toBe("hazel.v1")
		expect(echoedProtocol(offered, "hazel.mux.v1")).toBeUndefined()
		expect(echoedProtocol(new Request("https://x"), "hazel.v1")).toBeUndefined()
	})

	it("reads an attachment only when it is recognised", () => {
		const socket = (value: unknown) => ({
			send: () => {},
			close: () => {},
			serializeAttachment: () => {},
			deserializeAttachment: () => value,
		})
		const isV1 = (value: unknown): value is { readonly v: 1 } =>
			typeof value === "object" && value !== null && "v" in value && value.v === 1
		expect(readAttachment(socket({ v: 1 }), isV1)).toEqual({ v: 1 })
		expect(readAttachment(socket(null), isV1)).toBeUndefined()
	})
})
