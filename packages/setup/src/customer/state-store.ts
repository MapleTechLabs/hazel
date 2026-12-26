/**
 * Whether a release can still use the install's alchemy state store. The store is one Worker per
 * Cloudflare account; a deploy raises it to the version its Alchemy speaks, and an older Alchemy
 * refuses a newer store. So a release from before such a step cannot deploy any more, whatever its
 * migrations are.
 */
import { Option, Schema } from "effect"

/** The state store Worker (`STATE_STORE_SCRIPT_NAME` in `@alchemy.run/cloudflare`). */
export const STATE_STORE_SCRIPT = "alchemy-state-store"

/** The plain-text binding a store records its version in (`STATE_STORE_VERSION_BINDING` there). */
const VERSION_BINDING = "ALCHEMY_STATE_STORE_VERSION"

/**
 * Each store version and the first Alchemy that speaks it, newest first. When an Alchemy upgrade
 * raises `STATE_STORE_VERSION`, add it here (`state-store.test.ts` fails until then).
 */
const STORE_VERSIONS = [
	{ store: 9, alchemy: "2.0.0-beta.88" },
	{ store: 8, alchemy: "2.0.0-beta.85" },
] as const

const ALCHEMY_RE = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/

/** Sortable parts of an Alchemy version; a final release sorts after its betas. */
const parseAlchemy = (version: string): ReadonlyArray<number> | undefined => {
	const match = ALCHEMY_RE.exec(version)
	if (match === null) return undefined
	const beta = match[4] === undefined ? Number.POSITIVE_INFINITY : Number(match[4])
	return [Number(match[1]), Number(match[2]), Number(match[3]), beta]
}

/** Whether Alchemy `a` is older than `b` (never, when either is not a version). */
const isOlder = (a: string, b: string): boolean => {
	const other = parseAlchemy(b)
	if (other === undefined) return false
	for (const [index, part] of (parseAlchemy(a) ?? []).entries()) {
		const against = other[index] ?? 0
		if (part !== against) return part < against
	}
	return false
}

const RootPackage = Schema.fromJsonString(
	Schema.Struct({
		workspaces: Schema.Struct({
			catalogs: Schema.Struct({
				alchemy: Schema.Struct({ "@alchemy.run/cloudflare": Schema.String }),
			}),
		}),
	}),
)
const decodeRootPackage = Schema.decodeUnknownOption(RootPackage)

/** The Alchemy a commit deploys with, from its root `package.json`. */
export const alchemyVersionOf = (packageJson: string): string | undefined =>
	decodeRootPackage(packageJson).pipe(
		Option.map((root) => root.workspaces.catalogs.alchemy["@alchemy.run/cloudflare"]),
		Option.filter((version) => parseAlchemy(version) !== undefined),
		Option.getOrUndefined,
	)

/** The newest store version `alchemy` is known to speak; undefined when it is older than all listed. */
export const storeVersionOf = (alchemy: string): number | undefined => {
	if (parseAlchemy(alchemy) === undefined) return undefined
	return STORE_VERSIONS.find((known) => !isOlder(alchemy, known.alchemy))?.store
}

/** The version in the store Worker's settings (`GET .../workers/scripts/<name>/settings`), if recorded. */
export const recordedStoreVersion = (settings: Record<string, unknown> | undefined): number | undefined => {
	const bindings = settings?.bindings
	if (!Array.isArray(bindings)) return undefined
	// SAFETY: both fields are `unknown` and checked where they are read.
	const binding = (bindings as ReadonlyArray<{ name?: unknown; text?: unknown }>).find(
		(candidate) => candidate?.name === VERSION_BINDING,
	)
	const version = typeof binding?.text === "string" ? Number(binding.text) : Number.NaN
	return Number.isInteger(version) ? version : undefined
}

export type StoreSupport =
	| { readonly _tag: "Supported" }
	/** `needs`: the first Alchemy that speaks the store's version, when this installer knows it. */
	| { readonly _tag: "TooOld"; readonly needs: string | undefined }
	| { readonly _tag: "Unknown" }

/** Whether a release that deploys with `alchemy` can use a store at version `store`. */
export const storeSupport = (store: number | undefined, alchemy: string | undefined): StoreSupport => {
	if (store === undefined || alchemy === undefined || parseAlchemy(alchemy) === undefined)
		return { _tag: "Unknown" }
	const [newest] = STORE_VERSIONS
	// Newer than this installer knows: only an Alchemy it does know can be told to be too old.
	if (store > newest.store) {
		return isOlder(newest.alchemy, alchemy) ? { _tag: "Unknown" } : { _tag: "TooOld", needs: undefined }
	}
	const known = STORE_VERSIONS.find((candidate) => candidate.store === store)
	// Older than all listed: every customer release speaks more than that.
	if (known === undefined) return { _tag: "Supported" }
	return isOlder(alchemy, known.alchemy) ? { _tag: "TooOld", needs: known.alchemy } : { _tag: "Supported" }
}
