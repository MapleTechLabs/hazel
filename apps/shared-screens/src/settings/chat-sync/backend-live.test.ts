/** What a person reads when a provider's workspace cannot be connected, linked or migrated. */
import { HazelApiClient, HazelRpc } from "@hazel/client-data"
import { Clipboard } from "@hazel/client-data/platform"
import { UnauthorizedError } from "@hazel/domain/errors"
import { IntegrationResourceError } from "@hazel/domain/http"
import {
	ChatSyncIntegrationNotConnectedError,
	ChatSyncProviderUnavailableError,
	ChatSyncWorkspaceNotManagedError,
} from "@hazel/domain/rpc"
import {
	ChannelId,
	ExternalChannelId,
	OrganizationId,
	SyncChannelLinkId,
	SyncConnectionId,
} from "@hazel/schema"
import { Effect, Layer } from "effect"
import { describe, expect, test } from "vitest"
import { ProviderPage } from "../../app/provider-page"
import { ChatMigrationBackend } from "../../chat/migration/backend"
import { ChatSyncBackend } from "./backend"
import { chatSyncLayer } from "./backend-live"
import {
	createLinkFailureCopy,
	emailFailureCopy,
	isRetryable,
	linkFailureCopy,
	resourceFailureCopy,
} from "./model"

const organizationId = OrganizationId.make("00000000-0000-4000-8000-000000000001")
const syncConnectionId = SyncConnectionId.make("00000000-0000-4000-8000-000000000002")
const provider = "discord"
const externalWorkspaceId = "111111111111111111"

const unavailable = new ChatSyncProviderUnavailableError({ provider })
const notManaged = new ChatSyncWorkspaceNotManagedError({ provider, externalWorkspaceId })
const notConnected = new ChatSyncIntegrationNotConnectedError({ organizationId, provider })
const resource = (reason?: "Unavailable" | "NotManaged") =>
	new IntegrationResourceError({ url: "discord://guilds", message: "no", provider, reason })

/** Both backends over clients whose every call fails with `error`. */
const run = <A, E>(error: unknown, effect: Effect.Effect<A, E, ChatSyncBackend | ChatMigrationBackend>) => {
	const fails = () => Effect.fail(error)
	// SAFETY: the backends only call these clients' methods, and each one fails.
	const rpc = fails as unknown as HazelRpc["Service"]
	const lists = {
		"integration-resources": { getDiscordGuilds: fails, getDiscordGuildChannels: fails },
		integrations: { getOAuthUrl: fails },
	}
	// SAFETY: these tests ask it only for the calls above.
	const api = lists as unknown as HazelApiClient["Service"]
	const hosts = Layer.mergeAll(
		Layer.succeed(HazelRpc, rpc),
		Layer.succeed(HazelApiClient, api),
		Layer.mock(Clipboard, {}),
		Layer.mock(ProviderPage, {}),
	)
	return Effect.runPromise(
		Effect.flip(effect).pipe(Effect.provide(chatSyncLayer.pipe(Layer.provide(hosts)))),
	)
}

const connect = Effect.flatMap(ChatSyncBackend, (backend) =>
	backend.createConnection({
		organizationId,
		provider,
		externalWorkspaceId,
		externalWorkspaceName: "Server",
	}),
)
const link = Effect.flatMap(ChatSyncBackend, (backend) =>
	backend.createChannelLink({
		organizationId,
		syncConnectionId,
		hazelChannelId: ChannelId.make("00000000-0000-4000-8000-000000000003"),
		externalChannelId: ExternalChannelId.make("222222222222222222"),
		externalChannelName: "general",
		direction: "both",
		historyLimit: 0,
	}),
)
const channels = Effect.flatMap(ChatSyncBackend, (backend) =>
	backend.listExternalChannels(organizationId, provider, externalWorkspaceId),
)
const syncChannelLinkId = SyncChannelLinkId.make("00000000-0000-4000-8000-000000000004")
const remove = Effect.flatMap(ChatSyncBackend, (backend) =>
	backend.deleteConnection(organizationId, syncConnectionId),
)
const pause = Effect.flatMap(ChatSyncBackend, (backend) =>
	backend.updateChannelLink({
		organizationId,
		syncChannelLinkId,
		change: { _tag: "Active", isActive: false },
	}),
)
const unlink = Effect.flatMap(ChatSyncBackend, (backend) =>
	backend.deleteChannelLink(organizationId, syncChannelLinkId),
)
const inbox = {
	organizationId,
	displayName: "Support",
	supportAddress: null,
	hazelChannelId: ChannelId.make("00000000-0000-4000-8000-000000000003"),
}
const addInbox = Effect.flatMap(ChatSyncBackend, (backend) => backend.createEmailInbox(inbox))
const changeInbox = Effect.flatMap(ChatSyncBackend, (backend) =>
	backend.updateEmailInbox({ ...inbox, syncConnectionId }),
)
const prepare = Effect.flatMap(ChatMigrationBackend, (backend) =>
	backend.prepare(organizationId, provider, { id: externalWorkspaceId, name: "Server", owner: true }),
)
const authorize = Effect.flatMap(ChatMigrationBackend, (backend) =>
	backend.authorizationUrl(organizationId, provider, "/acme"),
)
const migrate = Effect.flatMap(ChatMigrationBackend, (backend) =>
	backend.migrate({ organizationId, syncConnectionId, channels: [], history: "none" }),
)

describe("chat sync failures", () => {
	test("a provider that did not answer says to try again", async () => {
		expect(await run(unavailable, connect)).toBe("ProviderUnavailable")
		expect(await run(unavailable, link)).toBe("ProviderUnavailable")
		expect(await run(resource("Unavailable"), channels)).toBe("ProviderUnavailable")
		const copy = { title: "Discord isn't responding", description: "Please try again in a moment." }
		expect(createLinkFailureCopy(provider, "ProviderUnavailable")).toEqual(copy)
		expect(resourceFailureCopy(provider, "ProviderUnavailable", "guilds")).toEqual(copy)
		expect(isRetryable("ProviderUnavailable")).toBe(true)
		expect(await run(unavailable, migrate)).toEqual({ ...copy, canRetry: true })
	})

	test("a server the account does not manage says how to connect one that does", async () => {
		expect(await run(notManaged, connect)).toBe("NotManaged")
		expect(await run(notManaged, link)).toBe("NotManaged")
		expect(await run(resource("NotManaged"), channels)).toBe("NotManaged")
		const copy = {
			title: "Discord account can't manage this server",
			description: "Reconnect Discord in Integrations with an account that manages it.",
		}
		expect(createLinkFailureCopy(provider, "NotManaged")).toEqual(copy)
		expect(await run(notManaged, migrate)).toEqual({ ...copy, canRetry: false })
	})

	test("someone who may not manage it reads who can", async () => {
		const refused = new UnauthorizedError({ message: "no", detail: "no" })
		const copy = {
			title: "You can't change this",
			description: "Only admins and owners can manage this workspace's integrations.",
		}
		for (const change of [connect, link, remove, pause, unlink, addInbox, changeInbox])
			expect(await run(refused, change)).toBe("NotPermitted")
		expect(linkFailureCopy("NotPermitted")).toEqual(copy)
		expect(emailFailureCopy("NotPermitted")).toEqual(copy)
		expect(createLinkFailureCopy(provider, "NotPermitted")).toEqual({
			title: "You can't link this channel",
			description: "Only admins and owners can link channels.",
		})
		expect(isRetryable("NotPermitted")).toBe(false)
		const problem = { ...copy, canRetry: false }
		expect(await run(refused, prepare)).toEqual(problem)
		expect(await run(refused, authorize)).toEqual(problem)
		expect(await run(refused, migrate)).toEqual(problem)
	})

	test("an account that is not connected, and a refusal, keep their own copy", async () => {
		expect(await run(notConnected, connect)).toBe("NotConnected")
		expect(await run(notConnected, link)).toBe("NotConnected")
		expect(await run(resource(), channels)).toBe("ProviderError")
	})
})
