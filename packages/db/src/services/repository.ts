import * as SQLite from "../sqlite"
import { DateTime, pipe, Struct } from "effect"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { Database, type DatabaseError } from "./database"

export interface RepositoryOptions<Col extends string, Name extends string> {
	idColumn: Col
	name: Name
}

export type PartialExcept<T, K extends keyof T> = Partial<Omit<T, K>> & Pick<T, K>

export class EntityNotFound extends Schema.TaggedError<EntityNotFound, { readonly brand: unique symbol }>()(
	"EntityNotFound",
	{
		type: Schema.String,
		id: Schema.Any,
	},
) {}

/** Struct fields that decode without services. */
export type ServiceFreeFields = { readonly [key: string]: Schema.Top & { readonly DecodingServices: never } }

/**
 * The domain schemas a repository validates writes with: `insert` decodes to a record without
 * services, `update` is a struct whose fields each write may leave out (all but the id).
 */
export interface RepositorySchemas<
	InsertType extends Readonly<Record<string, unknown>>,
	UpdateFields extends ServiceFreeFields,
> {
	readonly insert: Schema.Decoder<InsertType>
	readonly update: Schema.Struct<UpdateFields>
}

/** A whole row of a table with columns `Cols`, as a `SELECT` of every column decodes it. */
export type RowOf<Cols extends SQLite.ColumnDefs> = {
	readonly [K in keyof Cols & string]: SQLite.InferTS<Cols[K]>
}

export interface Repository<
	RecordType,
	InsertType,
	UpdateType,
	Col extends keyof UpdateType & string,
	_Name extends string,
	Id,
> {
	readonly insert: (
		insert: InsertType,
	) => Effect.Effect<ReadonlyArray<RecordType>, DatabaseError | Schema.SchemaError>

	readonly insertVoid: (insert: InsertType) => Effect.Effect<void, DatabaseError | Schema.SchemaError>

	readonly update: (
		update: PartialExcept<UpdateType, Col>,
	) => Effect.Effect<RecordType, DatabaseError | Schema.SchemaError>

	readonly updateVoid: (
		update: PartialExcept<UpdateType, Col>,
	) => Effect.Effect<void, DatabaseError | Schema.SchemaError>

	readonly findById: (id: Id) => Effect.Effect<Option.Option<RecordType>, DatabaseError>

	readonly with: <A, E, R>(
		id: Id,
		f: (item: RecordType) => Effect.Effect<A, E, R>,
	) => Effect.Effect<A, E | EntityNotFound | DatabaseError, R>

	readonly deleteById: (id: Id) => Effect.Effect<void, DatabaseError>
}

/**
 * The validated domain input as a row of `table`: keys the table has no column for are dropped
 * (domain insert schemas carry extras such as a message's `attachmentIds`), `undefined` leaves the
 * column to its default, and a `DateTime` becomes the `Date` the timestamp columns take.
 */
export const toRow = (
	table: SQLite.Table<string, SQLite.ColumnDefs, any, any>,
	input: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
	const row: Record<string, unknown> = {}
	for (const key of Object.keys(table.columns)) {
		const value = input[key]
		if (value === undefined) continue
		row[key] = DateTime.isDateTime(value) ? DateTime.toDate(value) : value
	}
	return row
}

export function makeRepository<
	TableName extends string,
	Cols extends SQLite.ColumnDefs,
	Defaulted extends string,
	InsertType extends Readonly<Record<string, unknown>>,
	UpdateFields extends ServiceFreeFields,
	Col extends keyof Cols & keyof Schema.Struct<UpdateFields>["Type"] & string,
	Name extends string,
>(
	table: SQLite.Table<TableName, Cols, Defaulted, never>,
	schemas: RepositorySchemas<InsertType, UpdateFields>,
	options: RepositoryOptions<Col, Name>,
): Effect.Effect<
	Repository<
		RowOf<Cols>,
		InsertType,
		Schema.Struct<UpdateFields>["Type"],
		Col,
		Name,
		SQLite.InferTS<Cols[Col]>
	>,
	never,
	Database
> {
	type RecordType = RowOf<Cols>
	type Id = SQLite.InferTS<Cols[Col]>
	type UpdateType = Schema.Struct<UpdateFields>["Type"]
	type UpdateInput = PartialExcept<UpdateType, Col>
	return Effect.gen(function* () {
		const db = yield* Database
		const { idColumn, name } = options
		const updateSchema = schemas.update.mapFields(Struct.map(Schema.optional))

		const decodeInsert = Schema.decodeUnknownEffect(schemas.insert)
		const decodeUpdate = Schema.decodeUnknownEffect(updateSchema)

		// Writes go through the table seen with any columns: the domain schema, not the compiler,
		// matched the row to the table's columns (`toRow` keeps only those). effect-orm's per-column
		// checks on a written row cannot resolve for a generic table.
		const writable: SQLite.Table<string, SQLite.ColumnDefs, string, never> = table
		// The RETURNING rows of such a write are whole rows of `table`, which the widened view
		// cannot say: the one place the repository asserts a type.
		const asRecords = (rows: ReadonlyArray<SQLite.SelectRowOf<typeof writable>>) =>
			rows as ReadonlyArray<RecordType>

		const insert = (data: InsertType) =>
			decodeInsert(data).pipe(
				Effect.flatMap((input) =>
					db
						.run(SQLite.insertInto(writable).values(toRow(table, input)).returning())
						.pipe(Effect.map(asRecords)),
				),
				Effect.withSpan(`${name}.insert`),
			)

		const insertVoid = (data: InsertType) =>
			decodeInsert(data).pipe(
				Effect.flatMap((input) => db.run(SQLite.insertInto(writable).values(toRow(table, input)))),
				Effect.asVoid,
				Effect.withSpan(`${name}.insertVoid`),
			)

		const updateRows = (data: UpdateInput) =>
			decodeUpdate(data).pipe(
				Effect.flatMap((input) => {
					const { [idColumn]: id, ...rest } = toRow(table, input)
					const set: Record<string, unknown> =
						Object.keys(rest).length > 0 ? rest : { [idColumn]: id }
					return db
						.run(
							SQLite.update(writable)
								.set(set)
								.where(($) => [$[idColumn].eq(id)])
								.returning(),
						)
						.pipe(Effect.map(asRecords))
				}),
			)

		const update = (data: UpdateInput) =>
			updateRows(data).pipe(
				Effect.flatMap((rows) =>
					rows.length > 0
						? Effect.succeed(rows[0])
						: Effect.die(new EntityNotFound({ type: name, id: data[idColumn] })),
				),
				Effect.withSpan(`${name}.update`),
			)

		const updateVoid = (data: UpdateInput) =>
			updateRows(data).pipe(Effect.asVoid, Effect.withSpan(`${name}.updateVoid`))

		const findById = (id: Id) =>
			db
				.first(
					SQLite.from(table)
						.select()
						.where(($) => [$[idColumn].eq(id)])
						.limit(1),
				)
				.pipe(Effect.withSpan(`${name}.findById`))

		const deleteById = (id: Id) =>
			db
				.run(SQLite.deleteFrom(table).where(($) => [$[idColumn].eq(id)]))
				.pipe(Effect.asVoid, Effect.withSpan(`${name}.deleteById`))

		const with_ = <A, E, R>(
			id: Id,
			f: (item: RecordType) => Effect.Effect<A, E, R>,
		): Effect.Effect<A, E | EntityNotFound | DatabaseError, R> =>
			pipe(
				findById(id),
				Effect.flatMap(
					Option.match({
						onNone: () => Effect.fail(new EntityNotFound({ type: name, id })),
						onSome: Effect.succeed,
					}),
				),
				Effect.flatMap(f),
			)

		return {
			insert,
			insertVoid,
			update,
			updateVoid,
			findById,
			deleteById,
			with: with_,
		}
	})
}
