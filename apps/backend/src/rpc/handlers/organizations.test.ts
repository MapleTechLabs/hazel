import { CurrentUser } from "@hazel/domain"
import { UserId } from "@hazel/schema"
import { ConfigProvider, Effect, Exit } from "effect"
import { describe, expect, it } from "vitest"
import {
	FakeStatus,
	makeFakeContextDev,
	northwindBrand,
} from "../../worker/objects/customers/enrichment/fixtures"
import { requireOrgCreationAllowed, suggestWorkspaceFor } from "./organizations"

const user = (email: string) =>
	new CurrentUser.Schema({
		id: UserId.make("00000000-0000-4000-8000-000000000001"),
		role: "member",
		email,
		isOnboarded: true,
		timezone: null,
		settings: null,
	})

/** `organization.create`'s ORG_CREATION check, as `email`, under `env`. */
const check = (env: Record<string, string>, email: string) =>
	Effect.runSync(
		requireOrgCreationAllowed.pipe(
			Effect.provideService(CurrentUser.Context, user(email)),
			Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
			Effect.exit,
		),
	)

describe("organization.create under ORG_CREATION", () => {
	it("lets anyone create an organization by default", () => {
		expect(Exit.isSuccess(check({}, "anyone@example.com"))).toBe(true)
		expect(Exit.isSuccess(check({ ORG_CREATION: "anyone" }, "anyone@example.com"))).toBe(true)
		expect(Exit.isSuccess(check({ ORG_CREATION: "bogus" }, "anyone@example.com"))).toBe(true)
	})

	it("lets only instance admins create one with `admins`", () => {
		const env = { ORG_CREATION: "admins", INSTANCE_ADMIN_EMAILS: "Admin@Acme.com, ops@acme.com" }
		expect(Exit.isSuccess(check(env, "admin@acme.com"))).toBe(true)
		expect(Exit.isSuccess(check(env, "OPS@acme.com"))).toBe(true)

		const refused = check(env, "member@acme.com")
		expect(refused).toMatchObject({
			_tag: "Failure",
			cause: {
				reasons: [
					{
						error: {
							_tag: "UnauthorizedError",
							message: "Only instance admins can create organizations on this Hazel instance",
						},
					},
				],
			},
		})
	})

	it("refuses everyone with `admins` and no admins listed", () => {
		expect(Exit.isFailure(check({ ORG_CREATION: "admins" }, "admin@acme.com"))).toBe(true)
	})
})

describe("the workspace suggested from an email's domain", () => {
	const suggest = (
		email: string,
		fake = makeFakeContextDev(),
		contextDev: ReturnType<typeof makeFakeContextDev>["contextDev"] = fake.contextDev,
	) => Effect.runPromise(suggestWorkspaceFor(contextDev, email)).then((suggestion) => ({ suggestion, fake }))

	const northwind = () => {
		const fake = makeFakeContextDev()
		fake.state.brands.set("northwind.dev", northwindBrand)
		return fake
	}

	it("is the company at the domain: its name, logo and size, from one quick Brand lookup", async () => {
		const { suggestion, fake } = await suggest("Ada@Northwind.dev", northwind())
		expect(suggestion).toEqual({
			domain: "northwind.dev",
			name: "Northwind Labs",
			logoUrl: "https://media.context.dev/northwind/icon.png",
			employeeRange: "201-500",
		})
		// Only the domain is sent, on the short deadline, and no company search follows.
		expect(fake.state.requests).toHaveLength(1)
		expect(fake.state.requests[0]).toMatchObject({
			path: "/brand/retrieve",
			body: {
				type: "by_domain",
				domain: "northwind.dev",
				timeoutOpts: { milliseconds: 20_000, behavior: "fail" },
			},
		})
		expect(JSON.stringify(fake.state.requests[0]?.body)).not.toContain("Ada")
	})

	it("is nothing for a mail provider's address, and nothing is looked up", async () => {
		const { suggestion, fake } = await suggest("ada@gmail.com")
		expect(suggestion).toBeNull()
		expect(fake.state.requests).toHaveLength(0)
	})

	it("is nothing when no company is known at the domain, or it has no name", async () => {
		expect((await suggest("ada@unknown.example")).suggestion).toBeNull()
		const nameless = makeFakeContextDev()
		nameless.state.brands.set("northwind.dev", { brand: { ...northwindBrand.brand, title: " " } })
		expect((await suggest("ada@northwind.dev", nameless)).suggestion).toBeNull()
	})

	it("is nothing, not a failure, when the lookup fails or is off", async () => {
		const failing = makeFakeContextDev()
		failing.state.brands.set("northwind.dev", new FakeStatus(500, "INTERNAL"))
		expect((await suggest("ada@northwind.dev", failing)).suggestion).toBeNull()
		const off = northwind()
		expect((await suggest("ada@northwind.dev", off, off.disabled)).suggestion).toBeNull()
		expect(off.state.requests).toHaveLength(0)
	})
})
