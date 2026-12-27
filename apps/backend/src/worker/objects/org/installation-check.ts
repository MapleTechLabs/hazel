/**
 * How many GitHub App installations an organization's active connections name, by what the
 * directory (`integration_index`) has for each. An installation that more than one connection names
 * is one. It changes and removes nothing. A deleted organization has nothing to count.
 *
 * How it runs, keeps its position and reports: `./one-time-count.ts`.
 */
import { Database, SQLite, schema } from "@hazel/db"
import { Effect, Option, Schema } from "effect"
import { Directory } from "../../../services/directory"
import { installationIdOf } from "./installation-index"
import { makeOneTimeCount } from "./one-time-count"

/** Raise it to have every object report the totals it kept once more. */
const REPORT = 1

/** Installations a step looks up in the directory, at most. */
export const INSTALLATIONS_PER_STEP = 20

const Progress = Schema.fromJsonString(
	Schema.Struct({
		/** The last installation taken: they go in the order of their ids, as text. */
		after: Schema.NullOr(Schema.String),
		steps: Schema.Finite,
		/** Starts of the next step so far. */
		attempts: Schema.Finite,
		own: Schema.Finite,
		other: Schema.Finite,
		missing: Schema.Finite,
	}),
)
type Progress = typeof Progress.Type

const START: Progress = { after: null, steps: 0, attempts: 0, own: 0, other: 0, missing: 0 }

/** The next installations after `progress`, counted; `null` when there are none left. */
const countNext = Effect.fnUntraced(function* (progress: Progress) {
	const db = yield* Database.Database
	const organization = yield* db.first(
		SQLite.from(schema.organizationsTable)
			.select("id")
			.where(($) => [$.deletedAt.isNull()])
			.limit(1),
	)
	if (Option.isNone(organization)) return null
	// All of them, for one installation to count once: a member has one at most, the organization one.
	const connections = yield* db.run(
		SQLite.from(schema.integrationConnectionsTable)
			.select("provider", "metadata")
			.where(($) => [$.provider.eq("github"), $.status.eq("active"), $.deletedAt.isNull()]),
	)
	const installations = new Set(
		connections.flatMap((connection) => {
			const id = installationIdOf(connection)
			return id === undefined ? [] : [id]
		}),
	)
	const { after } = progress
	const next = [...installations]
		.filter((id) => after === null || id > after)
		.sort()
		.slice(0, INSTALLATIONS_PER_STEP)
	const last = next.at(-1)
	if (last === undefined) return null

	const directory = yield* Directory
	const found = { own: progress.own, other: progress.other, missing: progress.missing }
	for (const id of next) {
		const holder = yield* directory.integration("github", id)
		if (Option.isNone(holder)) found.missing += 1
		else if (holder.value.organizationId === organization.value.id) found.own += 1
		else found.other += 1
	}
	return { after: last, steps: progress.steps + 1, attempts: 0, ...found } satisfies Progress
})

const totalsOf = ({ steps, own, other, missing }: Progress, failed: 0 | 1) => ({
	"installations.failed": failed,
	"installations.steps": steps,
	"installations.connected": own + other + missing,
	"installations.own": own,
	"installations.other": other,
	"installations.missing": missing,
})

export const installationCheck = makeOneTimeCount({
	key: "installationCheck",
	report: REPORT,
	start: START,
	progress: Progress,
	next: countNext,
	totals: totalsOf,
})
