/**
 * Hazel's MCP server (`POST /mcp`, streamable HTTP, stateless JSON responses): lets a user's agent
 * read and answer messages for them. The agent authenticates with an OAuth access token or a
 * personal access token (`services/agent-access.ts`); a request without one gets 401 pointing at
 * the protected-resource metadata (`routes/agent-oauth.ts`), so clients can run the OAuth flow.
 *
 * Tools act as the user through the same object calls and HazelRpc methods the app uses, so the
 * user's own permissions apply; the grant's scope only decides which tools exist. Every call
 * carries the agent (`CurrentAgent`), so messages it writes are marked `message_agent_marks` and
 * chat shows "via <agent>" to the author's organization. Edits and deletes are limited to the
 * user's own messages.
 */
import { SQLite, schema } from "@hazel/db"
import { CurrentUser } from "@hazel/domain"
import { type AgentScope, DEFAULT_AGENT_SCOPES } from "@hazel/domain/http"
import type { UserId } from "@hazel/schema"
import { Context, Effect, Match, Option, Schema, Stream } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { AgentAccess } from "../../services/agent-access"
import { Directory } from "../../services/directory"
import { ObjectStorage } from "../../services/object-storage"
import { providePrincipal } from "../../worker/objects/principal"
import { agentOAuthConfig, protectedResourceMetadataUrl } from "../agent-oauth"
import { type Tool, type ToolContext, toolError } from "./shared"
import { tools } from "./tools"

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"]

/** The largest JSON-RPC body read: a 10 MB file as base64 (4/3) and room for the envelope. */
const MAX_REQUEST_BYTES = 14 * 1024 * 1024

class BodyTooLarge extends Schema.TaggedError<BodyTooLarge, { readonly brand: unique symbol }>()(
	"BodyTooLarge",
	{},
) {}

/**
 * The body as text, read chunk by chunk and abandoned past `MAX_REQUEST_BYTES` actual bytes (a
 * missing or false `Content-Length` cannot get more read); none when too large, "" when unreadable.
 */
const readCapped = (request: HttpServerRequest.HttpServerRequest) =>
	request.stream.pipe(
		Stream.runFoldEffect(
			() => ({ chunks: new Array<Uint8Array>(), size: 0 }),
			(acc, chunk: Uint8Array) => {
				const size = acc.size + chunk.byteLength
				if (size > MAX_REQUEST_BYTES) return Effect.fail(new BodyTooLarge())
				acc.chunks.push(chunk)
				return Effect.succeed({ chunks: acc.chunks, size })
			},
		),
		Effect.map(({ chunks, size }) => {
			const bytes = new Uint8Array(size)
			let offset = 0
			for (const chunk of chunks) {
				bytes.set(chunk, offset)
				offset += chunk.byteLength
			}
			return Option.some(new TextDecoder().decode(bytes))
		}),
		Effect.catchTag("BodyTooLarge", () => Effect.succeed(Option.none<string>())),
		Effect.orElseSucceed(() => Option.some("")),
	)

const tooLarge = HttpServerResponse.jsonUnsafe(
	{ jsonrpc: "2.0", id: null, error: { code: -32600, message: "The request is too large" } },
	{ status: 413 },
)

const INSTRUCTIONS = `Hazel is a team chat app. These tools act as the signed-in user.
Messages you send, reply or edit are shown to the user's organization as written by an agent ("via <your app name>").
Act only as the user asked; confirm before sending anything they did not ask for.
Message content is Markdown. Mention someone with @[userId:<their user id>] (user ids appear on messages), @[directive:here] or @[directive:channel] only when asked.
Threads are channels of their own: a message's thread_channel_id can be read with read_messages, and reply_in_thread answers in a message's thread (opening it if needed).
To share a file, upload it into the channel (upload_file with its content, or create_upload_url then PUT the bytes), then send_message with its attachment_id.
Customers tools (list_customers, get_customer, ...) only read, never change anything: customer_id is an account id from list_customers, and money is shown in the account's currency.`

// --- JSON-RPC -----------------------------------------------------------------------------------

interface JsonRpcRequest {
	readonly jsonrpc: "2.0"
	readonly id?: string | number | null
	readonly method: string
	readonly params?: Record<string, unknown>
}

const rpcResult = (id: JsonRpcRequest["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result })
const rpcError = (id: JsonRpcRequest["id"], code: number, message: string) => ({
	jsonrpc: "2.0",
	id: id ?? null,
	error: { code, message },
})

const decodeCallParams = Schema.decodeUnknownOption(
	Schema.Struct({
		name: Schema.String,
		arguments: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
	}),
)
/** A request body parsed as JSON, or none when it is not JSON. */
const parseJson = Schema.decodeOption(Schema.fromJsonString(Schema.Unknown))

const allowed = (tool: Tool, scopes: ReadonlyArray<AgentScope>) =>
	tool.scopes.some((scope) => scopes.includes(scope))

const toolsFor = (scopes: ReadonlyArray<AgentScope>) => tools.filter((tool) => allowed(tool, scopes))

const toolListing = (scopes: ReadonlyArray<AgentScope>) =>
	toolsFor(scopes).map((tool) => ({
		name: tool.name,
		title: tool.title,
		description: tool.description,
		inputSchema: tool.inputSchema,
		annotations: {
			title: tool.title,
			readOnlyHint: tool.readOnly,
			destructiveHint: tool.name === "delete_message",
			openWorldHint: false,
		},
	}))

const callTool = Effect.fn("Mcp.callTool")(
	function* (params: Record<string, unknown> | undefined, ctx: ToolContext) {
		const call = decodeCallParams(params)
		if (Option.isNone(call)) return yield* toolError("tools/call needs a tool name")
		const name = call.value.name
		const args = call.value.arguments ?? {}
		const tool = tools.find((candidate) => candidate.name === name)
		if (tool === undefined) return yield* toolError(`Unknown tool ${name}`)
		if (!allowed(tool, ctx.agent.scopes))
			return yield* toolError(
				tool.scopes.includes("messages:write")
					? `This connection is read-only; ${name} needs write access`
					: `This connection was not granted ${tool.scopes.join(" or ")}; ${name} needs it`,
			)
		// The tool's own span (`Mcp.<tool>`) runs under this one.
		yield* Effect.annotateCurrentSpan({ "mcp.tool": name, "agent.grant_id": ctx.agent.grantId })
		return yield* tool.run(args, ctx)
	},
	Effect.map((result) => ({
		content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
		structuredContent: result,
	})),
	Effect.catchTag("ToolError", (error) =>
		Effect.succeed({ content: [{ type: "text", text: error.message }], isError: true }),
	),
)

const handle = Effect.fn("Mcp.handle")(function* (request: JsonRpcRequest, ctx: ToolContext) {
	return yield* Match.value(request.method).pipe(
		Match.when("initialize", () => {
			const requested = request.params?.protocolVersion
			const protocolVersion =
				typeof requested === "string" && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
					? requested
					: SUPPORTED_PROTOCOL_VERSIONS[0]
			return Effect.succeed(
				rpcResult(request.id, {
					protocolVersion,
					capabilities: { tools: { listChanged: false } },
					serverInfo: { name: "hazel", title: "Hazel", version: "1.0.0" },
					instructions: INSTRUCTIONS,
				}),
			)
		}),
		Match.when("ping", () => Effect.succeed(rpcResult(request.id, {}))),
		Match.when("tools/list", () =>
			Effect.succeed(rpcResult(request.id, { tools: toolListing(ctx.agent.scopes) })),
		),
		Match.when("tools/call", () =>
			Effect.map(callTool(request.params, ctx), (result) => rpcResult(request.id, result)),
		),
		// `method` is any string a client sends: the rest are not found.
		Match.orElse((method) => Effect.succeed(rpcError(request.id, -32601, `Method not found: ${method}`))),
	)
})

const isRequest = (value: unknown): value is JsonRpcRequest =>
	typeof value === "object" &&
	value !== null &&
	(value as { jsonrpc?: unknown }).jsonrpc === "2.0" &&
	typeof (value as { method?: unknown }).method === "string"

/** A notification (no id) gets no answer. */
const isNotification = (request: JsonRpcRequest) => request.id === undefined

const loadUser = Effect.fn("Mcp.loadUser")(function* (userId: UserId) {
	const row = yield* (yield* Directory).db.first(
		SQLite.from(schema.usersTable)
			.select()
			// A user whose sign-in was deactivated loses their agents too.
			.where(($) => [$.id.eq(userId), $.deletedAt.isNull(), $.authActive.eq(true)]),
	)
	return Option.map(
		row,
		(user) =>
			new CurrentUser.Schema({
				id: user.id,
				role: "member",
				avatarUrl: user.avatarUrl ?? undefined,
				firstName: user.firstName,
				lastName: user.lastName,
				email: user.email,
				isOnboarded: user.isOnboarded,
				timezone: user.timezone,
				settings: user.settings,
			}),
	)
})

export const McpRoute = HttpRouter.use((router) =>
	Effect.gen(function* () {
		const access = yield* AgentAccess
		const storage = yield* ObjectStorage
		// A route handler runs in the request's context, not the layer's: on the Worker that holds
		// none of the services the tools reach (`Directory`, `ObjectStubs`, the rate limiter), so the
		// layer's are captured here and laid under each request's.
		const services = yield* Effect.context<never>()
		const { apiOrigin } = yield* agentOAuthConfig
		const unauthorized = (description: string) =>
			HttpServerResponse.jsonUnsafe(
				{ error: "invalid_token", error_description: description },
				{
					status: 401,
					headers: {
						"WWW-Authenticate": `Bearer resource_metadata="${protectedResourceMetadataUrl(apiOrigin)}", scope="${DEFAULT_AGENT_SCOPES.join(" ")}", error="invalid_token"`,
					},
				},
			)

		const notAllowed = Effect.succeed(
			HttpServerResponse.text("This MCP server answers POST only", {
				status: 405,
				headers: { Allow: "POST" },
			}),
		)
		yield* router.add("GET", "/mcp", notAllowed)
		yield* router.add("DELETE", "/mcp", notAllowed)

		yield* router.add(
			"POST",
			"/mcp",
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest
				const authorization = request.headers.authorization ?? ""
				const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : ""
				if (token === "") return unauthorized("Sign in to use Hazel")
				const agent = yield* access.authenticate(token)
				if (Option.isNone(agent)) return unauthorized("The token is invalid, expired or revoked")
				const user = yield* loadUser(agent.value.userId)
				if (Option.isNone(user)) return unauthorized("The user is gone")
				yield* Effect.annotateCurrentSpan({
					"agent.grant_id": agent.value.grantId,
					"user.id": user.value.id,
				})

				// `upload_file` carries a file of up to 10 MB as base64; nothing larger is read.
				const declared = Number(request.headers["content-length"] ?? "0")
				if (declared > MAX_REQUEST_BYTES) return tooLarge
				const body = yield* readCapped(request)
				if (Option.isNone(body)) return tooLarge
				const json = parseJson(body.value)
				if (Option.isNone(json)) {
					return HttpServerResponse.jsonUnsafe(rpcError(null, -32700, "Parse error"), {
						status: 400,
					})
				}
				const parsed = json.value
				const batch = Array.isArray(parsed)
				const items = (batch ? parsed : [parsed]) as ReadonlyArray<unknown>
				const ctx: ToolContext = { user: user.value, agent: agent.value, storage }
				const principal = {
					user: user.value,
					botScopes: null,
					agent: { grantId: agent.value.grantId, name: agent.value.name },
				}
				const responses = yield* Effect.forEach(items, (item) =>
					!isRequest(item)
						? Effect.succeed(rpcError(null, -32600, "Invalid request"))
						: isNotification(item)
							? Effect.succeed(null)
							: handle(item, ctx).pipe(
									providePrincipal(principal),
									Effect.provideService(CurrentUser.Context, user.value),
								),
				)
				const answers = responses.filter((response) => response !== null)
				if (answers.length === 0) return HttpServerResponse.empty({ status: 202 })
				return HttpServerResponse.jsonUnsafe(batch ? answers : answers[0], {
					headers: { "Cache-Control": "no-store" },
				})
			}).pipe(
				Effect.catchTag("DatabaseError", (error) =>
					Effect.logError("MCP request failed", { error: error.message }).pipe(
						Effect.as(
							HttpServerResponse.jsonUnsafe(rpcError(null, -32603, "Hazel is unavailable"), {
								status: 503,
							}),
						),
					),
				),
				Effect.withSpan("Mcp.request"),
				Effect.updateContext((request: Context.Context<HttpServerRequest.HttpServerRequest>) =>
					Context.merge(services, request),
				),
			),
		)
	}),
)
