import { Cause, Effect, Exit } from "effect"
import { SqlClient } from "effect/sql"
import { describe, expect, it } from "vitest"
import { Database, SQLite, schema } from "."
import { layerMemory } from "./node"

const ID = crypto.randomUUID()

const runContact = (where: (email: SQLite.Expr<string | null>) => SQLite.Condition) =>
	Effect.runPromiseExit(
		Effect.gen(function* () {
			const db = yield* Database.Database
			return yield* db.run(
				SQLite.from(schema.customerContactsTable)
					.select("id")
					.where(($) => [where($.email)]),
			)
		}).pipe(Effect.provide(layerMemory)),
	)

describe("the check that values are bound", () => {
	it("leaves SQL a test writes itself alone", async () => {
		const rows = await Effect.runPromise(
			Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				return yield* sql.unsafe<{ id: string }>(`SELECT '${ID}' AS id`)
			}).pipe(Effect.provide(layerMemory)),
		)
		expect(rows).toEqual([{ id: ID }])
	})

	it.each([
		["an email address", "ada@example.com"],
		["an id", ID],
	])("refuses %s in a statement's text", async (_, value) => {
		const exit = await runContact((email) => SQLite.lower(email).eq(value))
		expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("A value is not bound")
	})

	it.each([
		["compared with a column", (email: SQLite.Expr<string | null>) => email.eq("ada@example.com")],
		[
			"bound beside an expression",
			(email: SQLite.Expr<string | null>) => SQLite.lower(email).eq(SQLite.bound("ada@example.com")),
		],
		["a constant", (email: SQLite.Expr<string | null>) => SQLite.lower(email).eq("none")],
	])("takes a value %s", async (_, where) => {
		expect(Exit.isSuccess(await runContact(where))).toBe(true)
	})
})
