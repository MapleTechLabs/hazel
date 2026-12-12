/** Rows an export carries across an object call and into NDJSON. */
import { Schema } from "effect"

/** A row's columns: `Date`s become ISO strings, every other column is already a JSON value. */
const ExportRows = Schema.Array(
	Schema.Record(Schema.String, Schema.Union([Schema.DateFromString, Schema.Unknown])),
)

/** Encodes rows read from SQLite for an export page. */
export const encodeExportRows = Schema.encodeSync(ExportRows)
