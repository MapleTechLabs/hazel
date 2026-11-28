/**
 * A request's state with the data it holds (ported from Foldkit's `AsyncData`, MIT): nothing asked
 * yet, loading, refreshing data on screen, failed, failed with data still on screen, loaded.
 */
import { Match, Option, Schema } from "effect"

export type AsyncData<A, E> =
	| { readonly _tag: "Idle" }
	| { readonly _tag: "Loading" }
	| { readonly _tag: "Refreshing"; readonly data: A }
	| { readonly _tag: "Failure"; readonly error: E }
	| { readonly _tag: "Stale"; readonly error: E; readonly data: A }
	| { readonly _tag: "Success"; readonly data: A }

export const Loading = (): { readonly _tag: "Loading" } => ({ _tag: "Loading" })
export const Refreshing = <A>(payload: { readonly data: A }) => ({
	_tag: "Refreshing" as const,
	data: payload.data,
})
export const Failure = <E>(payload: { readonly error: E }) => ({
	_tag: "Failure" as const,
	error: payload.error,
})
export const Stale = <A, E>(payload: { readonly error: E; readonly data: A }) => ({
	_tag: "Stale" as const,
	error: payload.error,
	data: payload.data,
})
export const Success = <A>(payload: { readonly data: A }) => ({
	_tag: "Success" as const,
	data: payload.data,
})

/** The six states over `data` and `error`, as a Schema for a Model field. */
export const makeSchema = <A extends Schema.Top, E extends Schema.Top>(data: A, error: E) =>
	Schema.Union([
		Schema.TaggedStruct("Idle", {}),
		Schema.TaggedStruct("Loading", {}),
		Schema.TaggedStruct("Refreshing", { data }),
		Schema.TaggedStruct("Failure", { error }),
		Schema.TaggedStruct("Stale", { error, data }),
		Schema.TaggedStruct("Success", { data }),
	])

/** The data of `Success`, `Refreshing` and `Stale`. */
export const getData = <A, E>(self: AsyncData<A, E>): Option.Option<A> =>
	self._tag === "Success" || self._tag === "Refreshing" || self._tag === "Stale"
		? Option.some(self.data)
		: Option.none()

/** Data on screen (`Success`, `Refreshing`, `Stale`), a `Failure`, or nothing yet (`Idle`, `Loading`). */
export const matchData = <A, E, B>(
	self: AsyncData<A, E>,
	handlers: {
		readonly onEmpty: () => B
		readonly onFailure: (error: E) => B
		readonly onData: (data: A) => B
	},
): B => {
	const data = getData(self)
	if (Option.isSome(data)) return handlers.onData(data.value)
	return self._tag === "Failure" ? handlers.onFailure(self.error) : handlers.onEmpty()
}

/**
 * Entering again: loaded data refreshes (`Refreshing`), no data loads (`Loading`), a request in
 * flight goes on (`None`, no new request).
 */
export const revalidateOrLoad = <A, E>(self: AsyncData<A, E>): Option.Option<AsyncData<A, E>> =>
	Match.value(self).pipe(
		Match.withReturnType<Option.Option<AsyncData<A, E>>>(),
		Match.tagsExhaustive({
			Idle: () => Option.some(Loading()),
			Failure: () => Option.some(Loading()),
			Loading: () => Option.none(),
			Refreshing: () => Option.none(),
			Stale: ({ data }) => Option.some(Refreshing({ data })),
			Success: ({ data }) => Option.some(Refreshing({ data })),
		}),
	)
