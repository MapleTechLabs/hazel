/** `loadBrokerConfig`: which configured keys turn the broker on. */
import { ConfigProvider, Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { loadBrokerConfig } from "./config"
import { generateBrokerSigningKey, generateInstanceKeys, generateStateKey } from "./crypto"

const brokerKey = await Effect.runPromise(generateBrokerSigningKey)
const acme = await Effect.runPromise(generateInstanceKeys)

const load = (stateKey: string) =>
	Effect.runPromise(
		loadBrokerConfig.pipe(
			Effect.provide(
				ConfigProvider.layer(
					ConfigProvider.fromUnknown({
						OAUTH_BROKER_ENABLED: "true",
						OAUTH_BROKER_STATE_KEY: stateKey,
						OAUTH_BROKER_SIGNING_KEY: JSON.stringify(brokerKey.privateKey),
						OAUTH_BROKER_INSTANCES: JSON.stringify([
							{ id: "acme", apiUrl: "https://api.acme.test", publicKey: acme.publicKey },
						]),
					}),
				),
			),
		),
	)

describe("loadBrokerConfig", () => {
	it("keeps a hand-written state key with one character past its last whole byte", async () => {
		// 44 characters are 33 whole bytes; a 45th carries no byte of its own.
		const key = `${Effect.runSync(generateStateKey)}AA`
		expect(key.length % 4).toBe(1)
		const config = await load(key)
		expect(Option.map(config, (c) => c.stateKey)).toEqual(Option.some(key.slice(0, -1)))
	})

	it("stays off for a state key under 32 bytes", async () => {
		expect(await load("c2hvcnQ")).toEqual(Option.none())
	})
})
