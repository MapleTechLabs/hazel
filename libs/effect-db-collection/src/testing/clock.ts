import { Context, Effect, Layer, Scope } from "effect"
import { TestClock } from "effect/testing"
import { makeSyncRuntime, silentServices, type SyncRuntime } from "../runtime"

/** A sync runtime on a `TestClock`: tests move time by hand, and nothing logs. */
export interface TestSyncRuntime {
	readonly runtime: SyncRuntime
	/** Lets settled promises (a token read, a store write) and the fibers they wake run. */
	readonly flush: () => Promise<void>
	/** Moves the clock `ms` forward, waking every timer due on the way, then flushes. */
	readonly advance: (ms: number) => Promise<void>
}

/** Real scheduler hops: whatever a settled promise woke has run by the time they are done. */
const flush = () => Effect.runPromise(Effect.repeat(Effect.yieldNow, { times: 9 }))

export const makeTestSyncRuntime = (): TestSyncRuntime => {
	const clock = Effect.runSync(Layer.buildWithScope(TestClock.layer(), Scope.makeUnsafe()))
	const runtime = makeSyncRuntime(Context.merge(silentServices, clock))
	return {
		runtime,
		flush,
		advance: async (ms) => {
			await flush()
			await runtime.promise(TestClock.adjust(ms))
			await flush()
		},
	}
}
