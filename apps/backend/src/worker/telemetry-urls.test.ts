import { hazelTelemetry } from "@hazel/infra/maple"
import { cachedRecoverable } from "@hazel/infra/cached-recoverable"
import { WorkerEnvironment } from "@alchemy.run/cloudflare/Workers"
import { RuntimeContext } from "alchemy/RuntimeContext"
import { buildEventTelemetry, type TelemetryLayer } from "alchemy/Telemetry"
import { Context, Effect, Layer, Tracer } from "effect"
import { HttpEffect } from "effect/http"
import { expect, it } from "vitest"
import { recordTelemetry } from "../test/recorded-telemetry"
import { buildApp } from "./http"
import { makeFakeApiEnv } from "./http-testing"

const ONE_TIME = "marker-one-time"

interface EventRuntime {
	telemetry?: TelemetryLayer
}

/** The per-event telemetry services a Worker with `hazelTelemetry` gives a request. */
const eventTelemetry = Effect.scoped(
	Effect.gen(function* () {
		const runtime: EventRuntime = {}
		yield* Layer.build(
			hazelTelemetry("test").pipe(
				Layer.provide(Layer.succeed(RuntimeContext, runtime as never)),
			) as Layer.Layer<never>,
		)
		return yield* buildEventTelemetry(Context.empty(), yield* Effect.scope, runtime.telemetry).pipe(
			Effect.provideService(WorkerEnvironment, {}),
		)
	}),
)

it.each([
	`/integrations/linear/callback?code=${ONE_TIME}&state=${ONE_TIME}&setup_action=install`,
	`/integrations/t3code/callback?code=${ONE_TIME}&state=${ONE_TIME}&setup_action=install`,
	`/integrations/slack/broker-callback?organization=1&flow=${ONE_TIME}&setup_action=install`,
	`/oauth-broker/slack/start?instance=1&state=${ONE_TIME}&setup_action=install`,
	`/auth/github/callback?code=${ONE_TIME}&state=${ONE_TIME}&setup_action=install`,
	`/no/such/route?code=${ONE_TIME}&setup_action=install`,
	`/html-renders/a/b?exp=1&sig=${ONE_TIME}&setup_action=install`,
])("the server span of %s names the parameters without the one-time values", async (path) => {
	const { env } = await makeFakeApiEnv({ frontendUrl: "https://app.hazel.sh" })
	const app = Effect.runSync(
		cachedRecoverable(buildApp(Context.empty(), env, {} as never, {} as never, {} as never)),
	)
	const telemetry = recordTelemetry()
	const recorder = await Effect.runPromise(Effect.scoped(Layer.build(telemetry.layer)))
	const context = Context.merge(await Effect.runPromise(eventTelemetry), recorder)
	await HttpEffect.toWebHandler(Effect.flatten(app) as never)(
		new Request(`https://api.test${path}`),
		context as Context.Context<Tracer.Tracer>,
	)
	const server = telemetry.spans.find((span) => span.kind === "server")
	expect(server?.attributes.get("url.query")).toContain("setup_action=install")
	expect(server?.attributes.get("url.full")).toContain("=REDACTED")
	expect(telemetry.text()).not.toContain(ONE_TIME)
})
