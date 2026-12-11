/**
 * The synced collections' row schemas. A model's timestamps are `JsonDate`s, which decode to a
 * `DateTime` or a `Date`; on the client every one decodes to a plain `Date`, so app code reads
 * `date.getTime()` and TanStack DB orders rows by them (it compares `Date`s by time, any other
 * object by reference).
 */
import { JsonDate } from "@hazel/domain/models"
import { DateTime, Option, Schema, SchemaAST, SchemaTransformation } from "effect"

/**
 * A synced timestamp: the wire's text (parsed as the models parse it, a zoneless time as UTC) or a
 * `Date` already, as a `Date`.
 */
export const SyncedDate = Schema.Union([
	Schema.Date,
	Schema.DateTimeUtcFromString.pipe(
		Schema.decodeTo(
			Schema.Date,
			SchemaTransformation.transform({
				decode: DateTime.toDateUtc,
				encode: DateTime.fromDateUnsafe,
			}),
		),
	),
]).pipe(Schema.annotate({ jsonSchema: { type: "string", format: "date-time" } }))

/** `T` with each timestamp a `Date`: what a synced row holds. */
export type SyncedRow<T> = { readonly [K in keyof T]: SyncedValue<T[K]> }
type SyncedValue<V> = V extends DateTime.Utc ? Date : V

/** The synced row schema of a model's `Struct`: its timestamp fields (`JsonDate`, or null) as `Date`s. */
export const syncedRow = <S extends Schema.Top & { readonly fields: Schema.Struct.Fields }>(
	schema: S,
): Schema.Codec<SyncedRow<S["Type"]>, unknown> => {
	const fields: Record<string, Field> = {}
	for (const [key, field] of Object.entries(schema.fields)) fields[key] = syncedField(field)
	const row: Schema.Top = Schema.Struct(fields)
	// SAFETY: the same fields, each `JsonDate` (`DateTime.Utc | Date`) now `SyncedDate` (`Date`); a
	// model's fields need no decoding services.
	return row as Schema.Codec<SyncedRow<S["Type"]>, unknown>
}

type Field = Schema.Struct.Fields[PropertyKey]

const syncedField = (field: Field): Field => {
	const ast = field.ast
	if (ast === JsonDate.ast) return SyncedDate
	if (
		SchemaAST.isUnion(ast) &&
		ast.types.length === 2 &&
		ast.types[0] === JsonDate.ast &&
		SchemaAST.isNull(ast.types[1])
	) {
		return Schema.NullOr(SyncedDate)
	}
	return field
}

/** Whether `ast` holds a `JsonDate` anywhere, which `syncedRow` would leave a `DateTime`. */
export const holdsJsonDate = (ast: SchemaAST.AST): boolean => {
	if (ast === JsonDate.ast) return true
	if (SchemaAST.isUnion(ast)) return ast.types.some(holdsJsonDate)
	if (SchemaAST.isObjects(ast))
		return (
			ast.propertySignatures.some((property) => holdsJsonDate(property.type)) ||
			ast.indexSignatures.some((index) => holdsJsonDate(index.type))
		)
	if (SchemaAST.isArrays(ast)) return [...ast.elements, ...ast.rest].some(holdsJsonDate)
	return false
}

/** A timestamp as a cache may hold it: a `Date`, its text, or epoch ms. */
const CachedDate = Schema.Union([SyncedDate, Schema.DateFromMillis])

/**
 * Turns a cached row's timestamps back into `Date`s. TanStack's persistence restores the `Date`s it
 * stored, but a cache can hold a timestamp as text (or epoch ms); the row is returned as is when
 * every timestamp already is a `Date`, or when one is no timestamp at all. Takes the model, as
 * `syncedRow` does.
 */
export const reviveDates = (model: Schema.Top & { readonly fields: Schema.Struct.Fields }) => {
	const keys = Object.entries(model.fields)
		.filter(([, field]) => syncedField(field) !== field)
		.map(([key]) => key)
	const isRevived = Schema.is(
		Schema.Struct(Object.fromEntries(keys.map((key) => [key, Schema.NullOr(Schema.Date)]))),
	)
	const decodeDates = Schema.decodeUnknownOption(
		Schema.Struct(Object.fromEntries(keys.map((key) => [key, Schema.NullOr(CachedDate)]))),
	)
	return <T extends object>(row: T): T => {
		if (isRevived(row)) return row
		return Option.match(decodeDates(row), {
			onNone: () => row,
			onSome: (dates) => ({ ...row, ...dates }),
		})
	}
}
