import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { ApnsPayload } from "@hazel/domain/push"
import { ChannelMemberRpcs, MessageRpcs, PushDeviceRpcs } from "@hazel/domain/rpc"
import { Exit, Schema } from "effect"
import { Rpc } from "effect/rpc"

/**
 * `bun run --cwd apps/ios contracts:generate`: the Swift side of the API contracts the app's Swift
 * calls without the script (push actions, the notification service), generated from the
 * `@hazel/domain` schemas, so a schema change that Swift would trip on fails CI instead of a phone.
 *
 * - `Contracts/Sources/HazelContracts/Contracts.generated.swift`: a `Codable` payload, success and
 *   error-tag type per RPC below, and the alert push's body (`@hazel/domain/push`).
 * - `Contracts/Tests/HazelContractsTests/Goldens/*.json`: each RPC's request line and exits, and each
 *   push, encoded by the schemas; the Swift tests decode them with the generated types and encode
 *   them back (`swift test --package-path apps/ios/Contracts`).
 *
 * Only shapes are shared: the extensions can't run the script, so the logic stays in Swift. The path
 * goes through JSON Schema (`Schema.toJsonSchemaDocument`, the encoded side), which is what's on the
 * wire. `--check` writes nothing and exits 1 when an output is stale.
 */

const contracts = resolve(import.meta.dirname, "../Contracts")
const swiftFile = resolve(contracts, "Sources/HazelContracts/Contracts.generated.swift")
const goldenDir = resolve(contracts, "Tests/HazelContractsTests/Goldens")

// MARK: the contracts

const ids = {
	channel: "0d4c3a1e-6b6f-4f7a-9d2c-6a3f7c1b2e40",
	user: "7b1e2f3a-4c5d-4e6f-8a9b-0c1d2e3f4a5b",
	message: "3f2e1d0c-9b8a-4776-8554-433221100fed",
	organization: "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d",
}
const token = "a1b2c3d4e5f60718293a4b5c6d7e8f90"

interface RpcContract {
	/** The Swift namespace. */
	readonly name: string
	readonly rpc: Rpc.AnyWithProps
	/** The request's payload, as JSON. */
	readonly payload: unknown
	/** The success value, as JSON. */
	readonly success: unknown
	/** One failure, as JSON. */
	readonly failure: unknown
}

const rpcOf = (
	group: { readonly requests: ReadonlyMap<string, Rpc.AnyWithProps> },
	tag: string,
): Rpc.AnyWithProps => {
	const rpc = group.requests.get(tag)
	if (rpc === undefined) throw new Error(`no RPC ${tag}`)
	return rpc
}

const unauthorized = { _tag: "UnauthorizedError", message: "Not a member", detail: "channel" }

const rpcs: ReadonlyArray<RpcContract> = [
	{
		name: "PushDeviceRegister",
		rpc: rpcOf(PushDeviceRpcs, "pushDevice.register"),
		payload: {
			token,
			environment: "production",
			bundleId: "hazel.app",
			voipToken: "f0e1d2c3b4a5968778695a4b3c2d1e0f",
		},
		success: null,
		failure: unauthorized,
	},
	{
		name: "PushDeviceUnregister",
		rpc: rpcOf(PushDeviceRpcs, "pushDevice.unregister"),
		payload: { token },
		success: null,
		failure: { _tag: "InternalServerError", message: "Database unavailable" },
	},
	{
		name: "ChannelMemberClearNotifications",
		rpc: rpcOf(ChannelMemberRpcs, "channelMember.clearNotifications"),
		payload: { channelId: ids.channel },
		success: { transactionId: "42" },
		failure: { _tag: "ChannelNotFoundError", channelId: ids.channel },
	},
	{
		name: "MessageCreate",
		rpc: rpcOf(MessageRpcs, "message.create"),
		payload: {
			channelId: ids.channel,
			authorId: ids.user,
			content: "On my way",
			embeds: null,
			replyToMessageId: null,
			threadChannelId: null,
			deletedAt: null,
			clientNonce: "c0ffee00-0000-4000-8000-000000000001",
		},
		success: {
			data: {
				id: ids.message,
				channelId: ids.channel,
				conversationId: null,
				authorId: ids.user,
				content: "On my way",
				embeds: null,
				replyToMessageId: null,
				threadChannelId: null,
				createdAt: "2026-12-11T09:30:00.000Z",
				updatedAt: null,
				deletedAt: null,
			},
			transactionId: "43",
		},
		failure: unauthorized,
	},
]

const pushes: ReadonlyArray<{ readonly name: string; readonly payload: unknown }> = [
	{
		name: "message",
		payload: {
			aps: {
				alert: { title: "Maya", body: "Lunch?" },
				sound: "default",
				badge: 3,
				"thread-id": ids.channel,
				"mutable-content": 1,
				category: "MESSAGE",
			},
			hazel: {
				path: `/${ids.organization}/chat/${ids.channel}`,
				channelId: ids.channel,
				notificationId: "9c8b7a6f-5e4d-4c3b-a29f-8e7d6c5b4a39",
				messageId: ids.message,
				organizationId: ids.organization,
				sender: { id: ids.user, name: "Maya", avatarUrl: "https://cdn.hazel.sh/avatars/maya.webp" },
				conversation: "#general",
			},
		},
	},
	{
		name: "call",
		payload: {
			aps: {
				alert: { title: "Maya", body: "Calling you" },
				sound: "ring.caf",
				"interruption-level": "time-sensitive",
				"thread-id": ids.channel,
				category: "CALL",
			},
			hazel: { kind: "call", path: `/${ids.organization}/chat/${ids.channel}`, channelId: ids.channel },
		},
	},
]

// MARK: JSON Schema to Swift

type Json = Schema.Json
type Node = Schema.JsonObject

const isNode = (value: Json | undefined): value is Node =>
	typeof value === "object" && value !== null && !Array.isArray(value)
const nodes = (value: Json | undefined): ReadonlyArray<Node> =>
	Array.isArray(value) ? value.filter((item): item is Node => isNode(item)) : []
const strings = (value: Json | undefined): ReadonlyArray<string> =>
	Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []

const toJson = Schema.decodeUnknownSync(Schema.Json)

/**
 * A domain schema as a JSON codec. The domain's schemas need no services; the RPC's fields only
 * say `Schema.Top`, which leaves them open.
 */
const jsonCodec = (schema: Schema.Top) => Schema.toCodecJson(schema as Schema.Codec<unknown, unknown>)

const swiftKeywords = new Set([
	"default",
	"case",
	"class",
	"func",
	"init",
	"let",
	"var",
	"in",
	"is",
	"struct",
	"enum",
	"protocol",
	"self",
	"Self",
	"Type",
	"where",
	"return",
	"static",
	"public",
	"private",
	"extension",
	"operator",
])
const camel = (name: string) =>
	name
		.replace(/^_+/, "")
		.replace(/[-.\s_](\w)/g, (_, c: string) => c.toUpperCase())
		.replace(/^(\d)/, "n$1")
const ident = (name: string) => {
	const value = camel(name)
	return swiftKeywords.has(value) ? `\`${value}\`` : value
}
/** Type names Swift or Foundation already mean something by, in the scopes the types nest in. */
const takenTypeNames = new Set(["Type", "Self", "Protocol", "Data", "Error", "Any", "Date", "URL"])
const typeName = (name: string) => {
	const value = camel(name)
	const upper = value.charAt(0).toUpperCase() + value.slice(1)
	return takenTypeNames.has(upper) ? `${upper}Value` : upper
}
const singular = (name: string) => (name.endsWith("s") && name.length > 1 ? name.slice(0, -1) : `${name}Item`)
/** An enum case: `UnauthorizedError` → `unauthorizedError`, `MESSAGE` → `message`. */
const caseName = (value: string) => {
	const name = camel(value)
	const lower = /^[A-Z0-9_]+$/.test(name)
		? name.toLowerCase()
		: name.charAt(0).toLowerCase() + name.slice(1)
	return swiftKeywords.has(lower) ? `\`${lower}\`` : lower
}
const str = (value: string) => JSON.stringify(value)
const indent = (text: string, by = "    ") =>
	text
		.split("\n")
		.map((line) => (line === "" ? line : by + line))
		.join("\n")

interface Scope {
	readonly definitions: Node
	/** The Swift path of the type being built (`MessageCreate.Payload`). */
	readonly path: string
	/** Declarations nested in the type being built. */
	readonly nested: Array<string>
	/** Each object schema already declared, by its JSON, with its Swift path: one type per shape. */
	readonly declared: Map<string, string>
}

/** A JSON Schema as a Swift type; nullable as `T?`. */
const swiftType = (
	schema: Node,
	hint: string,
	scope: Scope,
): { readonly type: string; readonly nullable: boolean } => {
	const anyOf = nodes(schema.anyOf)
	if (anyOf.length > 0) {
		// `DateTime`'s encoded side is a union of two strings: one member per distinct shape.
		const distinct = [...new Map(anyOf.map((member) => [JSON.stringify(member), member])).values()]
		const nonNull = distinct.filter((member) => member.type !== "null")
		const nullable = nonNull.length < distinct.length
		if (nonNull.length === 1) {
			const [only] = nonNull
			if (only !== undefined) return { type: swiftType(only, hint, scope).type, nullable }
		}
		return { type: "JSONValue", nullable }
	}
	const ref = schema.$ref
	if (typeof ref === "string") {
		const name = ref.split("/").at(-1) ?? hint
		const target = scope.definitions[name]
		if (!isNode(target)) throw new Error(`unresolved ${ref}`)
		return swiftType(target, name.replace(/Encoded$/, ""), scope)
	}
	const values = schema.enum
	if (Array.isArray(values)) {
		const name = typeName(hint)
		if (values.every((value) => typeof value === "string")) {
			scope.nested.push(stringEnum(name, strings(values)))
			return { type: name, nullable: false }
		}
		if (values.every((value) => typeof value === "number" && Number.isInteger(value))) {
			return { type: "Int", nullable: false }
		}
		if (values.every((value) => typeof value === "boolean")) return { type: "Bool", nullable: false }
		return { type: "JSONValue", nullable: false }
	}
	switch (schema.type) {
		case "string":
			return { type: "String", nullable: false }
		case "integer":
			return { type: "Int", nullable: false }
		case "number":
			return { type: "Double", nullable: false }
		case "boolean":
			return { type: "Bool", nullable: false }
		case "null":
			return { type: "JSONNull", nullable: false }
		case "array": {
			const items = schema.items
			if (!isNode(items)) return { type: "[JSONValue]", nullable: false }
			return { type: `[${swiftType(items, singular(hint), scope).type}]`, nullable: false }
		}
		case "object": {
			if (!isNode(schema.properties)) return { type: "[String: JSONValue]", nullable: false }
			const key = JSON.stringify(schema)
			const known = scope.declared.get(key)
			if (known !== undefined) return { type: known, nullable: false }
			const name = typeName(hint)
			const path = `${scope.path}.${name}`
			scope.declared.set(key, path)
			scope.nested.push(struct(name, schema, { ...scope, path, nested: [] }))
			return { type: name, nullable: false }
		}
		default:
			return { type: "JSONValue", nullable: false }
	}
}

/**
 * A string literal union as an open set: the values the schema names now, and any other a newer api
 * sends, which an older app must still decode (the push's `category`, an error's `_tag`).
 */
const stringEnum = (name: string, values: ReadonlyArray<string>) =>
	[
		`public struct ${name}: OpenStringEnum {`,
		"    public let rawValue: String",
		"    public init(rawValue: String) { self.rawValue = rawValue }",
		...values.map(
			(value) => `    public static let ${caseName(value)} = ${name}(rawValue: ${str(value)})`,
		),
		`    public static let known: [${name}] = [${values.map((value) => `.${caseName(value)}`).join(", ")}]`,
		"}",
	].join("\n")

/**
 * A struct for an object schema. Decoding is synthesized (a missing or null optional is nil);
 * encoding is written out, so a required nullable field goes as `null` and an optional one is left out.
 */
const struct = (name: string, schema: Node, scope: Scope): string => {
	const properties = isNode(schema.properties) ? schema.properties : {}
	const required = new Set(strings(schema.required))
	const fields = Object.entries(properties).flatMap(([key, value]) => {
		if (!isNode(value)) return []
		const { type, nullable } = swiftType(value, key, scope)
		const isRequired = required.has(key)
		const optional = nullable || !isRequired
		return [{ key, name: ident(key), type: optional ? `${type}?` : type, isRequired, optional }]
	})
	const plain = (field: { readonly name: string }) => field.name.replaceAll("`", "")
	const lines = [
		`public struct ${name}: Codable, Sendable, Equatable {`,
		...fields.map((field) => `    public var ${field.name}: ${field.type}`),
		"",
		`    public init(${fields.map((field) => `${plain(field)}: ${field.type}${field.isRequired ? "" : " = nil"}`).join(", ")}) {`,
		...fields.map((field) => `        self.${plain(field)} = ${plain(field)}`),
		"    }",
		"",
		"    enum CodingKeys: String, CodingKey {",
		...fields.map((field) =>
			plain(field) === field.key
				? `        case ${field.name}`
				: `        case ${field.name} = ${str(field.key)}`,
		),
		"    }",
		"",
		"    public func encode(to encoder: any Encoder) throws {",
		...(fields.length === 0
			? []
			: ["        var container = encoder.container(keyedBy: CodingKeys.self)"]),
		...fields.map((field) =>
			field.isRequired
				? `        try container.encode(${field.name}, forKey: .${field.name})`
				: `        try container.encodeIfPresent(${field.name}, forKey: .${field.name})`,
		),
		"    }",
		...scope.nested.flatMap((declaration) => ["", indent(declaration)]),
		"}",
	]
	return lines.join("\n")
}

const documentOf = (schema: Schema.Top) => {
	const document = toJson(Schema.toJsonSchemaDocument(schema))
	if (!isNode(document) || !isNode(document.schema)) throw new Error("no JSON Schema")
	return { schema: document.schema, definitions: isNode(document.definitions) ? document.definitions : {} }
}

/** A schema as a named Swift type in `namespace`: a struct for an object, a typealias otherwise. */
const declare = (
	namespace: string,
	name: string,
	schema: Schema.Top,
	declared: Map<string, string>,
): string => {
	const { schema: root, definitions } = documentOf(schema)
	if (root.type === "null") return `public typealias ${name} = JSONNull`
	const path = namespace === "" ? name : `${namespace}.${name}`
	if (root.type === "object" && isNode(root.properties)) {
		declared.set(JSON.stringify(root), path)
		return struct(name, root, { definitions, path, nested: [], declared })
	}
	const scope: Scope = { definitions, path: namespace, nested: [], declared }
	const { type, nullable } = swiftType(root, name, scope)
	return [...scope.nested, `public typealias ${name} = ${type}${nullable ? "?" : ""}`].join("\n\n")
}

/** The error union's `_tag`s. */
const errorTags = (schema: Schema.Top): ReadonlyArray<string> => {
	const { schema: root, definitions } = documentOf(schema)
	const members = nodes(root.anyOf).length > 0 ? nodes(root.anyOf) : [root]
	return members.flatMap((member) => {
		const ref = member.$ref
		const target = typeof ref === "string" ? definitions[ref.split("/").at(-1) ?? ""] : member
		if (!isNode(target) || !isNode(target.properties)) return []
		const tag = target.properties._tag
		return isNode(tag) ? strings(tag.enum) : []
	})
}

const rpcNamespace = (contract: RpcContract, declared: Map<string, string>) =>
	[
		`/// \`${contract.rpc._tag}\` (\`@hazel/domain\`).`,
		`public enum ${contract.name}: RpcContract {`,
		`    public static let tag = ${str(contract.rpc._tag)}`,
		"",
		indent(declare(contract.name, "Payload", contract.rpc.payloadSchema, declared)),
		"",
		indent(declare(contract.name, "Success", contract.rpc.successSchema, declared)),
		"",
		indent(stringEnum("ErrorTag", errorTags(contract.rpc.errorSchema))),
		"}",
	].join("\n")

export const generateSwiftContracts = (): string => {
	const declared = new Map<string, string>()
	return [
		"// Generated by `bun run --cwd apps/ios contracts:generate` (`apps/ios/scripts/swift-contracts.ts`)",
		"// from the `@hazel/domain` schemas. Do not edit.",
		"",
		"import Foundation",
		"",
		...rpcs.flatMap((contract) => [rpcNamespace(contract, declared), ""]),
		"/// The alert push's body (`@hazel/domain/push`).",
		declare("", "PushPayload", ApnsPayload, declared),
		"",
	].join("\n")
}

// MARK: goldens

const encodeJson = (schema: Schema.Top, value: unknown): Json => {
	const codec = jsonCodec(schema)
	return toJson(Schema.encodeUnknownSync(codec)(Schema.decodeUnknownSync(codec)(value)))
}

const exitLine = (exit: Json): Json => ({ _tag: "Exit", requestId: "1", exit })

export const goldens = (): ReadonlyArray<{ readonly name: string; readonly content: string }> => {
	const pretty = (value: Json) => `${JSON.stringify(value, null, "\t")}\n`
	return [
		...rpcs.flatMap((contract) => {
			const exitCodec = jsonCodec(Rpc.exitSchema(contract.rpc))
			const exit = (value: Exit.Exit<unknown, unknown>) =>
				toJson(Schema.encodeUnknownSync(exitCodec)(value))
			const error = Schema.decodeUnknownSync(jsonCodec(contract.rpc.errorSchema))(contract.failure)
			const success = Schema.decodeUnknownSync(jsonCodec(contract.rpc.successSchema))(contract.success)
			return [
				{
					name: `${contract.name}.request.json`,
					content: pretty({
						_tag: "Request",
						id: "1",
						tag: contract.rpc._tag,
						payload: encodeJson(contract.rpc.payloadSchema, contract.payload),
						headers: [],
					}),
				},
				{
					name: `${contract.name}.success.json`,
					content: pretty(exitLine(exit(Exit.succeed(success)))),
				},
				{ name: `${contract.name}.failure.json`, content: pretty(exitLine(exit(Exit.fail(error)))) },
			]
		}),
		...pushes.map((push) => ({
			name: `PushPayload.${push.name}.json`,
			content: pretty(encodeJson(ApnsPayload, push.payload)),
		})),
	]
}

// MARK: files

export const outputs = (): ReadonlyArray<{ readonly path: string; readonly content: string }> => [
	{ path: swiftFile, content: generateSwiftContracts() },
	...goldens().map((golden) => ({ path: resolve(goldenDir, golden.name), content: golden.content })),
]

const read = (path: string) => {
	try {
		return readFileSync(path, "utf8")
	} catch {
		return undefined
	}
}

/** Outputs whose file differs from what the schemas give now, and goldens no contract gives any more. */
export const staleOutputs = (): ReadonlyArray<string> => {
	const all = outputs()
	const expected = new Set(all.map((output) => output.path))
	const extra = (() => {
		try {
			return readdirSync(goldenDir)
				.map((name) => resolve(goldenDir, name))
				.filter((path) => !expected.has(path))
		} catch {
			return []
		}
	})()
	return [
		...all.filter((output) => read(output.path) !== output.content).map((output) => output.path),
		...extra,
	]
}

if (import.meta.main) {
	if (process.argv.includes("--check")) {
		const stale = staleOutputs()
		for (const path of stale) console.error(`stale: ${path} (bun run --cwd apps/ios contracts:generate)`)
		process.exit(stale.length === 0 ? 0 : 1)
	}
	rmSync(goldenDir, { recursive: true, force: true })
	mkdirSync(goldenDir, { recursive: true })
	for (const output of outputs()) writeFileSync(output.path, output.content)
	console.log(
		outputs()
			.map((output) => output.path)
			.join("\n"),
	)
}
