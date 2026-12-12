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
	const synced = syncedTimestamp(ast)
	if (synced === null) return field
	// A key the model lets an older backend omit (`optionalKey`) stays one that may be absent.
	return ast.context?.isOptional === true ? Schema.optionalKey(synced) : synced
}

/** The `Date` schema for a timestamp field's type (`JsonDate`, or it or null); null for any other. */
const syncedTimestamp = (ast: SchemaAST.AST): Schema.Top | null => {
	if (ast === JsonDate.ast) return SyncedDate
	if (
		SchemaAST.isUnion(ast) &&
		ast.types.length === 2 &&
		ast.types[0] === JsonDate.ast &&
		SchemaAST.isNull(ast.types[1])
	)
		return Schema.NullOr(SyncedDate)
	return null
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
	const timestamps = Object.entries(model.fields)
		.filter(([, field]) => syncedField(field) !== field)
		.map(([key, field]) => ({ key, isOptional: field.ast.context?.isOptional === true }))
	// A timestamp the model lets be absent may be absent from the cache too.
	const structOf = <V extends Schema.Top>(value: V) =>
		Schema.Struct(
			Object.fromEntries(
				timestamps.map(({ key, isOptional }) => [
					key,
					isOptional ? Schema.optionalKey(Schema.NullOr(value)) : Schema.NullOr(value),
				]),
			),
		)
	const isRevived = Schema.is(structOf(Schema.Date))
	const decodeDates = Schema.decodeUnknownOption(structOf(CachedDate))
	return <T extends object>(row: T): T => {
		if (isRevived(row)) return row
		return Option.match(decodeDates(row), {
			onNone: () => row,
			onSome: (dates) => ({ ...row, ...dates }),
		})
	}
}
