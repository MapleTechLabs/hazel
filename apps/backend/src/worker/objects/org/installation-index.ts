/**
 * Which GitHub App installations are the org's in the directory (`integration_index`): one that a
 * connection of the org names. The org's object decides both ways, one change at a time: it reserves
 * an installation before it saves the connection, and releases one only when, at that moment, no
 * connection names it. The turns are one object instance's: a directory write still under way when
 * its object ends can land late, during a turn of the next instance.
 */
import { Database, SQLite, schema } from "@hazel/db"
import type { IntegrationConnection } from "@hazel/domain/models"
import { Context, Effect, type Semaphore } from "effect"
import { Directory, type IntegrationIndexRow } from "../../../services/directory"

type InstallationId = IntegrationIndexRow["externalId"]

/** The GitHub App installation a connection names (`metadata.installationId`). */
export const installationIdOf = (
	connection: Pick<IntegrationConnection.Type, "provider" | "metadata">,
): InstallationId | undefined => {
	const value = connection.provider === "github" ? connection.metadata?.installationId : undefined
	return typeof value === "string" || typeof value === "number" ? String(value) : undefined
}

/** One object instance's turn to change its org's installations: one permit, made with the instance. */
export class InstallationTurn extends Context.Service<InstallationTurn, Semaphore.Semaphore>()(
	"@hazel/backend/InstallationTurn",
) {}

/** Runs one change to the org's installations at a time: a reservation until its save has ended. */
export const changingInstallations = <A, E, R>(change: Effect.Effect<A, E, R>) =>
	Effect.flatMap(InstallationTurn, (turn) => turn.withPermit(change))

const isNamed = Effect.fn("OrgObject.isInstallationNamed")(function* (installationId: InstallationId) {
	const db = yield* Database.Database
	const connections = yield* db.run(
		SQLite.from(schema.integrationConnectionsTable)
			.select("provider", "metadata")
			.where(($) => [$.provider.eq("github"), $.deletedAt.isNull()]),
	)
	return connections.some((connection) => installationIdOf(connection) === installationId)
})

/** Drops the org's row unless a connection names the installation now. */
export const releaseInstallation = Effect.fn("OrgObject.releaseInstallation")(function* (
	row: IntegrationIndexRow,
) {
	const directory = yield* Directory
	yield* Effect.gen(function* () {
		if (!(yield* isNamed(row.externalId))) yield* directory.deleteIntegration(row)
	}).pipe(
		// The permit is held until the directory has answered, also when the delivery times out.
		Effect.uninterruptible,
		changingInstallations,
	)
})
