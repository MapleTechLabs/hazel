import { Config, Effect, Redacted } from "effect"
import { describe, expect, it } from "vitest"
import { workerEnvLayer, WorkerEnvironment } from "./worker-runtime.ts"

const read = <A>(config: Config.Config<A>, env: Record<string, unknown>) =>
	Effect.runPromise(
		Effect.gen(function* () {
			return yield* config
		}).pipe(Effect.provide(workerEnvLayer(env))),
	)

/** What alchemy leaves on the env for a `Config` value its deploy bound. */
const marker = (value: string) => JSON.stringify({ _tag: "Redacted", value })

describe("workerEnvLayer", () => {
	it("reads a blank binding as an empty string, not as a missing one", async () => {
		expect(await read(Config.String("FOO"), { FOO: "" })).toBe("")
		await expect(read(Config.String("FOO"), {})).rejects.toThrow()
	})

	it.each(['{"a":1}', "[1,2]", "false", "1.0", "12345678901234567890", "null", '"quoted"'])(
		"keeps the plain string %s as it is",
		async (value) => {
			expect(await read(Config.String("FOO"), { FOO: value })).toBe(value)
		},
	)

	it.each([
		["a plain value", "secret"],
		["a blank value", ""],
		["JSON", '{"kid":"k1","keys":[{"n":"a\\"b"}]}'],
		["a multi-line key", "-----BEGIN PRIVATE KEY-----\nMIIabc+/=\nxyz\n-----END PRIVATE KEY-----\n"],
	])("unwraps a Redacted marker around %s", async (_, value) => {
		expect(await read(Config.String("FOO"), { FOO: marker(value) })).toBe(value)
		expect(Redacted.value(await read(Config.Redacted("FOO"), { FOO: marker(value) }))).toBe(value)
	})

	it("hands on the env itself, its object bindings included", async () => {
		const env = { FOO: "", BUCKET: { get: () => "object" } }
		const provided = await Effect.runPromise(WorkerEnvironment.pipe(Effect.provide(workerEnvLayer(env))))
		expect(provided).toBe(env)
	})
})
