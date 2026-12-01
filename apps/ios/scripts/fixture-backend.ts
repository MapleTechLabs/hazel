/**
 * The offline fixture as a real backend on localhost: HTTP (`/auth/*`, `/rpc`) from
 * `fixture/offline-backend.ts`, sync sockets (`/sync/mux`, `/sync/<kind>/<id>`) from
 * `fixture/fixture-socket.ts`, over Bun's HTTP and WebSocket server. For the G3 gate (iOS, JSC).
 *
 *   bun scripts/fixture-backend.ts [port] [--dms] [--big] [--thread]   (default 4320; --dms seeds
 *   more DMs, --big gives #engineering 3,000 messages, --thread a thread on #general,
 *   --photos <dir> the dir's .jpg files as image attachments on #general's last message,
 *   --html <file.html> a message ending #general that shows the page as an HTML render,
 *   --page <id> a parity page fixture's rows and RPC answers, repeatable,
 *   --gifs <dir> the dir's `<name>.gif`/`.webp`/`.jpg` triples as the GIF picker's results,
 *   --voice real calls on LiveKit with the `LIVEKIT_*` keys in the environment (`fixture/voice-livekit.ts`);
 *   uploads always presign to this server, whose PUT takes the bytes and keeps nothing)
 *
 * Server-side changes, to prove liveness (each prints the transaction id):
 *   curl -X POST '127.0.0.1:4320/__fixture/unread?channel=<channel id>'        one more unread
 *   curl -X POST '127.0.0.1:4320/__fixture/rename?channel=<channel id>&name=x' rename a channel
 *   curl -X POST '127.0.0.1:4320/__fixture/dm?channel=<channel id>&text=hi'       a DM's new last message
 *   curl -X POST '127.0.0.1:4320/__fixture/notify?channel=<channel id>&text=hi'  a new mention of Ada
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { basename } from "node:path"
import type { WebSocketLike } from "@hazel/effect-db-collection"
import { fixtureNotifications, makeOfflineFetch } from "../fixture/offline-backend"
import { currentUser } from "../fixture/offline-session"
import { makeFixtureServer, makeFixtureWebSocket } from "../fixture/fixture-socket"
import type { PageFixture } from "../fixture/page-fixture"
import { seedDms } from "../fixture/dm-seed"
import { seedGeneralThread, snapshotWithThread } from "../fixture/thread-seed"
import { makeFixtureHtmlRender } from "../fixture/html-render"
import { bigChannel } from "../fixture/big-channel"
import { voiceRpcs } from "../fixture/voice-livekit"
import {
	snapshotFor,
	adaUserId,
	channelMemberRows,
	channelRows,
	generalMessageRows,
	notificationRows,
	orgId,
	userRows,
} from "../fixture/snapshot"

/** The slice of Bun's server API used here (the app's tsconfig has no Bun types). */
interface ServerWebSocket<T> {
	readonly data: T
	send(data: string): void
	close(code?: number, reason?: string): void
}
declare const Bun: {
	serve<T>(options: {
		port: number
		hostname: string
		/** Seconds a connection may stay idle (Bun's default 10, at most 255). */
		idleTimeout?: number
		fetch: (
			request: Request,
			server: {
				upgrade(request: Request, options: { data: T; headers: Record<string, string> }): boolean
			},
		) => Response | Promise<Response> | undefined
		websocket: {
			open(ws: ServerWebSocket<T>): void
			message(ws: ServerWebSocket<T>, message: string | Uint8Array): void
			close(ws: ServerWebSocket<T>, code: number): void
		}
	}): { readonly port: number; stop(): void }
}

// The optional port comes first; a flag in its place (`--latency 1200`) leaves the default.
const portArg = process.argv[2]
const port = portArg !== undefined && /^\d+$/.test(portArg) ? Number(portArg) : 4320
const backendUrl = `http://127.0.0.1:${port}`
const server = makeFixtureServer()
// `--latency <ms>`: each sync frame reaches the app that much later, as on a real network (first-load layout).
const latencyIndex = process.argv.indexOf("--latency")
const latencyMs = latencyIndex === -1 ? 0 : Number(process.argv[latencyIndex + 1] ?? 0)
// `--http-latency <ms>`: each API answer (RPC, HTTP) that much later, a phone network's round trip.
const httpLatencyIndex = process.argv.indexOf("--http-latency")
const httpLatencyMs = httpLatencyIndex === -1 ? 0 : Number(process.argv[httpLatencyIndex + 1] ?? 0)
// With `--thread`, the thread's own source answers as an empty channel's (`thread-seed.ts`).
const FixtureWebSocket = makeFixtureWebSocket({
	server,
	// History pages as the source objects page it: a 3,000-message snapshot would pass URLSession's
	// 1 MiB WebSocket message limit (close 1009).
	pageSize: 100,
	snapshot: process.argv.includes("--thread") ? snapshotWithThread : snapshotFor,
})
// `--page <id>` (repeatable): a parity page's RPC answers and rows (`fixture/pages/<id>.ts`), so a
// screen that needs them (an invitation, a public invite link) shows on the simulator.
const pageIds = process.argv.flatMap((arg, index) =>
	arg === "--page" && process.argv[index + 1] !== undefined ? [process.argv[index + 1] ?? ""] : [],
)
const pages = await Promise.all(
	pageIds.map(async (id): Promise<PageFixture> => (await import(`../fixture/pages/${id}.ts`)).default),
)
for (const page of pages) page.seed?.(server)
// `--html <file>`: #general ends with that page as an HTML render, served as the api serves one.
const htmlIndex = process.argv.indexOf("--html")
const htmlFile = htmlIndex === -1 ? undefined : process.argv[htmlIndex + 1]
const render = htmlFile === undefined ? undefined : await makeFixtureHtmlRender(htmlFile)
if (render !== undefined) server.write("channel", render.message.channelId, "messages", [render.message])
const offlineFetch = makeOfflineFetch({
	backendUrl,
	htmlRenderUrl: render?.url,
	user: currentUser,
	server,
	rpcs: Object.assign(
		{
			// An upload to this server (`/uploads/presign`) completes as a stored attachment.
			"attachment.complete": (payload: Record<string, unknown>) => ({
				id: payload.id,
				organizationId: orgId,
				channelId: payload.channelId,
				messageId: null,
				fileName: "upload",
				fileSize: 0,
				externalUrl: null,
				uploadedBy: adaUserId,
				status: "complete",
				uploadedAt: new Date().toISOString(),
				deletedAt: null,
			}),
		},
		...pages.map((page) => page.rpcs ?? {}),
		process.argv.includes("--voice")
			? voiceRpcs(server, {
					id: adaUserId,
					name: `${currentUser.firstName} ${currentUser.lastName}`,
					avatarUrl: currentUser.avatarUrl ?? null,
				})
			: {},
	),
	onRequest: (method, path) => console.log(`[http] ${method} ${path}`),
	onUnknownRpc: (tag) => console.log(`[rpc] no fixture answer for ${tag}`),
})

/** Rows as changed so far, so repeated changes build on each other. */
const members = new Map(channelMemberRows.map((row) => [row.id, row]))
const channels = new Map(channelRows.map((row) => [row.id, row]))

if (process.argv.includes("--dms")) {
	const seeded = seedDms(server)
	for (const row of seeded.channels) channels.set(row.id, row)
	for (const row of seeded.members) members.set(row.id, row)
}
// `--thread`: the Benchmarks thread on #general's last message, as the demo build has it.
if (process.argv.includes("--thread")) seedGeneralThread(server)
// `--big`: #engineering with 3,000 messages (`fixture/big-channel.ts`), the performance bar's channel.
if (process.argv.includes("--big")) {
	const big = bigChannel(3000)
	server.write("channel", big.channelId, "messages", big.messages)
	server.write("channel", big.channelId, "message_reactions", big.reactions)
}

// `--gifs <dir>`: the GIF picker's KLIPY answers (`/klipy/*`), each `<name>.gif` with its `.webp`
// animation and `.jpg` still, served at `/__fixture/gif/<file>`; every page repeats the set.
const gifsIndex = process.argv.indexOf("--gifs")
const gifsDir = gifsIndex === -1 ? undefined : process.argv[gifsIndex + 1]
const gifNames =
	gifsDir === undefined
		? []
		: readdirSync(gifsDir)
				.filter((name) => name.endsWith(".gif"))
				.map((name) => name.slice(0, -4))
				.sort()

const klipy = (url: URL): Response | undefined => {
	if (gifsDir === undefined) return undefined
	const json = (body: unknown) =>
		new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })
	if (url.pathname === "/klipy/categories")
		return json({
			categories: ["Happy", "Thank you", "Yes", "Wow"].map((category) => ({
				category,
				query: category.toLowerCase(),
				preview_url: "",
			})),
		})
	if (url.pathname !== "/klipy/trending" && url.pathname !== "/klipy/search") return undefined
	const page = Number(url.searchParams.get("page") ?? "1")
	const base = `http://127.0.0.1:${port}/__fixture/gif`
	const variant = (name: string, ext: string) => {
		const [, width, height] = /(\d+)x(\d+)/.exec(name) ?? ["", "200", "150"]
		return {
			url: `${base}/${encodeURIComponent(`${name}.${ext}`)}`,
			width: Number(width),
			height: Number(height),
			size: 1,
		}
	}
	const resolution = (name: string) => ({
		gif: variant(name, "gif"),
		webp: variant(name, "webp"),
		jpg: variant(name, "jpg"),
		mp4: variant(name, "gif"),
		webm: variant(name, "gif"),
	})
	const data = Array.from({ length: 4 }, () => gifNames)
		.flat()
		.map((name, index) => ({
			id: page * 1000 + index,
			slug: `${name}-${page}-${index}`,
			title: `${url.searchParams.get("q") ?? "trending"} ${index + 1}`,
			file: { hd: resolution(name), md: resolution(name), sm: resolution(name), xs: resolution(name) },
			type: "gif",
			blur_preview: "",
		}))
	return json({ data, current_page: page, per_page: data.length, has_next: page < 3 })
}

// `--photos <dir>`: the dir's JPEGs, served at `/__fixture/photo/<name>`, on #general's last message.
const photosIndex = process.argv.indexOf("--photos")
const photosDir = photosIndex === -1 ? undefined : process.argv[photosIndex + 1]
const photoNames =
	photosDir === undefined
		? []
		: readdirSync(photosDir)
				.filter((name) => /\.(jpe?g|png)$/i.test(name))
				.sort()
if (photosDir !== undefined) {
	const names = photoNames
	const last = generalMessageRows.at(-1)
	if (last !== undefined)
		server.write(
			"channel",
			last.channelId,
			"attachments",
			names.map((name, index) => ({
				id: `00000000-0000-4000-8000-0000000d${String(index).padStart(4, "0")}`,
				organizationId: orgId,
				channelId: last.channelId,
				messageId: last.id,
				fileName: name,
				fileSize: statSync(`${photosDir}/${name}`).size,
				externalUrl: `http://127.0.0.1:${port}/__fixture/photo/${encodeURIComponent(name)}`,
				uploadedBy: last.authorId,
				status: "complete",
				uploadedAt: last.createdAt,
				deletedAt: null,
			})),
		)
}

const change = (url: URL): Response => {
	const channelId = url.searchParams.get("channel") ?? ""
	if (url.pathname === "/__fixture/unread") {
		const member = [...members.values()].find(
			(row) => row.channelId === channelId && row.userId === adaUserId,
		)
		if (member === undefined) return new Response("no such membership\n", { status: 404 })
		const next = { ...member, notificationCount: member.notificationCount + 1 }
		members.set(next.id, next)
		const tx = server.write("org", orgId, "channel_members", [next])
		return new Response(`${tx} unread=${next.notificationCount}\n`)
	}
	if (url.pathname === "/__fixture/rename") {
		const channel = channels.get(channelId as never)
		if (channel === undefined) return new Response("no such channel\n", { status: 404 })
		const next = { ...channel, name: url.searchParams.get("name") ?? `${channel.name}-renamed` }
		channels.set(next.id, next)
		const tx = server.write("org", orgId, "channels", [next])
		return new Response(`${tx} name=${next.name}\n`)
	}
	if (url.pathname === "/__fixture/dm") {
		// The newest message from the DM's first other member: the preview, its time, one more unread.
		const channel = channels.get(channelId as never)
		const author = [...members.values()].find(
			(row) => row.channelId === channelId && row.userId !== adaUserId,
		)
		const mine = [...members.values()].find(
			(row) => row.channelId === channelId && row.userId === adaUserId,
		)
		if (channel === undefined || author === undefined || mine === undefined)
			return new Response("no such DM\n", { status: 404 })
		const next = {
			...channel,
			lastMessageAt: new Date().toISOString(),
			lastMessageAuthorId: author.userId,
			lastMessagePreview: url.searchParams.get("text") ?? "New message",
		}
		const member = { ...mine, notificationCount: mine.notificationCount + 1 }
		channels.set(next.id, next)
		members.set(member.id, member)
		server.write("org", orgId, "channels", [next])
		const tx = server.write("org", orgId, "channel_members", [member])
		return new Response(`${tx} preview=${next.lastMessagePreview} unread=${member.notificationCount}\n`)
	}
	if (url.pathname === "/__fixture/notify") {
		// A message in the channel that mentions Ada, and her notification for it.
		const channel = channels.get(channelId as never)
		const [template] = notificationRows
		const author = userRows.find((row) => row.id !== adaUserId)
		if (channel === undefined || template === undefined || author === undefined)
			return new Response("no such channel\n", { status: 404 })
		const now = new Date().toISOString()
		const messageId = crypto.randomUUID()
		server.write("channel", channel.id, "messages", [
			{
				id: messageId,
				channelId: channel.id,
				conversationId: null,
				authorId: author.id,
				content: `@[userId:${adaUserId}] ${url.searchParams.get("text") ?? "are you around?"}`,
				embeds: null,
				replyToMessageId: null,
				threadChannelId: null,
				createdAt: now,
				updatedAt: null,
				deletedAt: null,
			},
		])
		const notification = {
			...template,
			id: crypto.randomUUID(),
			targetedResourceId: channel.id,
			resourceId: messageId,
			reason: "mention",
			createdAt: now,
			readAt: null,
		}
		fixtureNotifications.set(notification.id, notification)
		const tx = server.write("user", adaUserId, "notifications", [notification])
		return new Response(`${tx} notification=${notification.id}\n`)
	}
	return new Response("unknown change\n", { status: 404 })
}

type SocketData = { readonly url: string; readonly protocols: Array<string>; fixture?: WebSocketLike }

Bun.serve<SocketData>({
	port,
	hostname: "127.0.0.1",
	// A delayed answer (`--http-latency`) must not outlast the idle timeout.
	idleTimeout: Math.min(255, Math.max(10, Math.ceil(httpLatencyMs / 1000) + 10)),
	fetch: (request, bun) => {
		const url = new URL(request.url)
		if (url.pathname.startsWith("/sync/")) {
			const protocols = (request.headers.get("sec-websocket-protocol") ?? "")
				.split(",")
				.map((part) => part.trim())
				.filter((part) => part !== "")
			const upgraded = bun.upgrade(request, {
				data: { url: `ws://127.0.0.1:${port}${url.pathname}`, protocols },
				// The first offered subprotocol is the protocol version; the second is the token.
				headers: protocols[0] === undefined ? {} : { "Sec-WebSocket-Protocol": protocols[0] },
			})
			return upgraded ? undefined : new Response("upgrade failed", { status: 400 })
		}
		if (request.method === "POST" && url.pathname.startsWith("/__fixture/")) return change(url)
		if (url.pathname === "/health") return new Response("ok\n")
		const gifs = klipy(url)
		if (gifs !== undefined) return gifs
		// Uploads (the composer's attachments, settings images): a presign to this server, whose PUT
		// takes the bytes and keeps nothing; `attachment.complete` is answered from its schema.
		if (request.method === "POST" && url.pathname === "/uploads/presign")
			return request
				.json()
				.then((body: { type?: string; channelId?: string; fileName?: string; fileSize?: number }) => {
					const id = crypto.randomUUID()
					const fileUrl = `http://127.0.0.1:${port}/__fixture/upload/${id}`
					// An attachment presign creates its row (uploading), synced to the channel, as the api does.
					if (body.type === "attachment" && body.channelId !== undefined)
						server.write("channel", body.channelId, "attachments", [
							{
								id,
								organizationId: orgId,
								channelId: body.channelId,
								messageId: null,
								fileName: body.fileName ?? "upload",
								fileSize: body.fileSize ?? 0,
								externalUrl: null,
								uploadedBy: adaUserId,
								status: "uploading",
								uploadedAt: new Date().toISOString(),
								deletedAt: null,
							},
						])
					return new Response(
						JSON.stringify({
							uploadUrl: fileUrl,
							key: `uploads/${id}`,
							publicUrl: fileUrl,
							resourceId: id,
						}),
						{ headers: { "content-type": "application/json" } },
					)
				})
		if (request.method === "PUT" && url.pathname.startsWith("/__fixture/upload/"))
			return request.arrayBuffer().then((body) => {
				console.log(`[upload] ${url.pathname} ${body.byteLength} bytes`)
				return new Response(null, { status: 200 })
			})
		if (gifsDir !== undefined && url.pathname.startsWith("/__fixture/gif/")) {
			const file = basename(decodeURIComponent(url.pathname))
			return gifNames.includes(file.replace(/\.(gif|webp|jpg)$/, ""))
				? new Response(readFileSync(`${gifsDir}/${file}`))
				: new Response("no such gif\n", { status: 404 })
		}
		if (photosDir !== undefined && url.pathname.startsWith("/__fixture/photo/")) {
			const name = basename(decodeURIComponent(url.pathname))
			return photoNames.includes(name)
				? new Response(readFileSync(`${photosDir}/${name}`))
				: new Response("no such photo\n", { status: 404 })
		}
		if (httpLatencyMs <= 0) return offlineFetch(request)
		return new Promise<void>((resolve) => setTimeout(resolve, httpLatencyMs)).then(() =>
			offlineFetch(request),
		)
	},
	websocket: {
		open: (ws: ServerWebSocket<SocketData>) => {
			console.log(`[ws] open ${ws.data.url} [${ws.data.protocols[0] ?? ""}]`)
			const fixture = new FixtureWebSocket(ws.data.url, ws.data.protocols)
			fixture.onmessage = ({ data }) =>
				latencyMs > 0
					? void setTimeout(() => ws.send(String(data)), latencyMs)
					: void ws.send(String(data))
			fixture.onclose = ({ code, reason }) => ws.close(code, reason)
			ws.data.fixture = fixture
		},
		message: (ws: ServerWebSocket<SocketData>, message) => {
			const fixture = ws.data.fixture
			if (fixture === undefined) return
			const send = () => fixture.send(String(message))
			// The fixture socket opens on a microtask; a frame sent first waits for it.
			if (fixture.readyState === 1) send()
			else queueMicrotask(send)
		},
		close: (ws: ServerWebSocket<SocketData>, code) => {
			console.log(`[ws] close ${ws.data.url} ${code}`)
			ws.data.fixture?.close()
		},
	},
})

console.log(`fixture backend on ${backendUrl} (org ${orgId}, user ${adaUserId})`)
