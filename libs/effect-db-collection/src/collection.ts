/**
 * TanStack DB collections fed by Durable Object sources through a {@link SyncHub}.
 *
 * Each collection mirrors its table's rows with the set of sources that delivered each key (a
 * `users` row arrives from every org the user shares), so a source's reset or close removes only
 * the rows no other source still holds.
 */
import { parseWritePosition, type SyncPageCursor, type SyncSeq, type SyncWindow } from "@hazel/domain/sync"
import type {
	ChangeMessageOrDeleteKeyMessage,
	Collection,
	CollectionConfig,
	LoadSubsetOptions,
	SyncConfig,
	SyncPersistenceScannedRow,
	UtilsRecord,
} from "@tanstack/db"
import {
	BTreeIndex,
	createCollection as tanstackCreateCollection,
	validateSyncPersistenceCapability,
} from "@tanstack/db"
import { Deferred, Effect, type Fiber, PubSub, Result, Schema, type Scope } from "effect"
import type { SyncRunTable } from "./connection"
import { AwaitTxIdError, InvalidTxIdError, type SyncSourceTerminalError, TxIdTimeoutError } from "./errors"
import { type HistoryDemand, HistoryPager, type HistoryState } from "./history"
import { ensureSources, type SyncHub, type SyncRetention, type SyncRunInfo, type SyncTableSink } from "./hub"
import { extractPartitionValues } from "./subset"
import { after, cancel, log, type SyncLogLevel } from "./runtime"
import { type SourceKey, sourceKey } from "./types"
import { cursorOfWire, isBelowWindow } from "./window"

export type { CollectionStatus } from "@tanstack/db"

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

/**
 * A changing set of sources. `get()` returns `undefined` while the set is not known yet (e.g. the
 * user's orgs before `user_organizations` synced); the collection is not ready until it is.
 */
export interface SourceSet {
	readonly get: () => ReadonlyArray<SourceKey> | undefined
	readonly subscribe: (listener: () => void) => () => void
}

export interface MutableSourceSet extends SourceSet {
	readonly set: (sources: ReadonlyArray<SourceKey> | undefined) => void
}

/** A {@link SourceSet} the app sets, e.g. from the `user_organizations` collection. */
export const sourceSet = (initial?: ReadonlyArray<SourceKey>): MutableSourceSet => {
	let current = initial
	const listeners = new Set<() => void>()
	return {
		get: () => current,
		set: (sources) => {
			current = sources
			for (const listener of listeners) listener()
		},
		subscribe: (listener) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
	}
}

/**
 * Rows partitioned by channel: the collection is `on-demand` and opens `channel:<id>` for every
 * channel a query's predicate names in `field`.
 */
export interface ChannelPartition {
	readonly partition: "channel"
	readonly field: string
}

export const channelPartition = (field = "channelId"): ChannelPartition => ({ partition: "channel", field })

export type CollectionSources = ReadonlyArray<SourceKey> | SourceSet | ChannelPartition

const isChannelPartition = (sources: CollectionSources): sources is ChannelPartition =>
	"partition" in sources && sources.partition === "channel"

const isSourceSet = (sources: CollectionSources): sources is SourceSet =>
	!Array.isArray(sources) && "subscribe" in sources

// ---------------------------------------------------------------------------
// Mirror
// ---------------------------------------------------------------------------

type SyncParams<T extends object, TKey extends string | number> = Parameters<SyncConfig<T, TKey>["sync"]>[0]

interface MirrorRow<T> {
	value: T
	readonly sources: Set<SourceKey>
	/** The row's place in a paged table's history (from its wire `createdAt` and `id`). */
	cursor: SyncPageCursor | undefined
	/** `value` is from a source's kept state: what storage or a stream says of the row is newer. */
	isKept: boolean
}

/** The row metadata a persisted collection stores: the sources that held the row. */
interface StoredRowMetadata {
	readonly sources: ReadonlyArray<SourceKey>
}

const sourcesOfMetadata = (metadata: unknown): ReadonlyArray<SourceKey> => {
	const sources = (metadata as Partial<StoredRowMetadata> | undefined)?.sources
	return Array.isArray(sources)
		? sources.filter((source): source is SourceKey => typeof source === "string" && source.includes(":"))
		: []
}

/** A persisted collection's metadata key for the seq its rows of `source` reflect. */
const SEQ_PREFIX = "seq:"

/** How long a persisted collection's restore may go on once its sources answered. */
const RESTORE_GRACE_MS = 5000

/** How long a persisted collection batches the seqs it stores (rows always land before them). */
const SEQ_FLUSH_MS = 1000

/** What a mirror knows of one source; `freshSourceState` when it knows nothing. */
interface SourceState {
	/**
	 * Where its rows come from: a persisted collection's storage, until the source's snapshot
	 * replaces them (`restored`: last session's rows); its snapshot this session (`delivered`: a
	 * stored copy is stale); or nothing yet (`none`).
	 */
	origin: "none" | "restored" | "delivered"
	/**
	 * A run of it did not fully reach the collection (a row the schema cannot decode, a rejected
	 * write or commit): its seq is not stored, so the next load asks for a snapshot instead of
	 * resuming past the missing rows. A clean snapshot of the source clears it.
	 */
	lossy: boolean
	/** The seq its rows reflect: every run up to it applied, or restored. */
	seq: SyncSeq | undefined
	/** `seq` was restored with the rows stored with it: they are whole up to it. */
	seqRestored: boolean
	/** The stored seq is behind `seq`: the next flush writes (or deletes) it. */
	seqDirty: boolean
	/** Its rows are its kept state from an earlier load, at this seq (until its snapshot arrives). */
	keptSeq: SyncSeq | undefined
}

const freshSourceState = (): SourceState => ({
	origin: "none",
	lossy: false,
	seq: undefined,
	seqRestored: false,
	seqDirty: false,
	keptSeq: undefined,
})

const isFresh = (state: SourceState): boolean =>
	state.origin === "none" &&
	!state.lossy &&
	state.seq === undefined &&
	!state.seqRestored &&
	!state.seqDirty &&
	state.keptSeq === undefined

/** @internal Exported for tests. */
export class SourceMirror<T extends object, TKey extends string | number> implements SyncTableSink {
	readonly rows = new Map<TKey, MirrorRow<T>>()
	/** Each source's history window of this table, when the source pages it. */
	readonly windows = new Map<SourceKey, SyncWindow>()
	/** Each source's {@link SourceState}; a source back to a fresh state is dropped from it. */
	private readonly sources = new Map<SourceKey, SourceState>()
	/** Called after every run a source applied. */
	onRun: ((source: SourceKey, reset: boolean) => void) | undefined
	private target: SyncParams<T, TKey> | null = null
	/** Whether the collection persists its rows: writes then carry each row's sources. */
	private persistent = false
	/** Bumped on detach, so a restore that finishes after it does nothing. */
	private attachment = 0
	/** The stored rows: being read, handed over, or given up on (the read failed). */
	storage: "restoring" | "restored" | "failed" = "restoring"
	/** Called when `storage` settles. */
	onStorage: (() => void) | undefined
	private pendingReceipt: Promise<void> | undefined
	private seqFlush: Fiber.Fiber<void> | undefined
	/** Done once the first attach restored the stored rows (persisted collections). */
	private readonly restored = Deferred.makeUnsafe<void>()
	/** Whether the collection holds rows of `source` (it leases it). */
	concerns: (source: SourceKey) => boolean = () => false

	constructor(
		readonly table: string,
		private readonly collectionId: string | undefined,
		private readonly decode: (row: unknown) => Result.Result<T, Schema.SchemaError>,
		private readonly getKey: (item: T) => TKey,
		/** The hub's runtime (timers, logs) and its events (undecodable rows). */
		private readonly hub: Pick<SyncHub, "runtime" | "events">,
		/** The collection is wrapped in a persistence that restores its rows when it starts. */
		private readonly expectsRestore: boolean,
		/** Fixes a stored row (`DoCollectionConfig.reviveStored`). */
		private readonly reviveStored: (row: T) => T = (row) => row,
	) {}

	private log(level: SyncLogLevel, message: string, annotations: Record<string, unknown>): void {
		log(this.hub.runtime, level, message, annotations)
	}

	private settleRestored(storage: "restored" | "failed"): void {
		this.storage = storage
		Deferred.doneUnsafe(this.restored, Effect.void)
		this.onStorage?.()
	}

	/**
	 * The collection goes on without its storage: nothing of it is stored any more, no source resumes
	 * after a stored seq, and what was restored goes (its source's snapshot, asked for since, brings it).
	 */
	forgetStorage(): void {
		this.persistent = false
		for (const source of this.restoredSources()) {
			for (const [key, row] of this.rows) {
				if (row.sources.delete(source) && row.sources.size === 0) this.rows.delete(key)
			}
		}
		for (const [source, state] of this.sources) {
			Object.assign(state, freshSourceState(), {
				origin: state.origin === "delivered" ? "delivered" : "none",
			})
			this.prune(source)
		}
	}

	private stateOf(source: SourceKey): SourceState {
		let state = this.sources.get(source)
		if (state === undefined) {
			state = freshSourceState()
			this.sources.set(source, state)
		}
		return state
	}

	/** Forgets `source` once nothing about it is left (nor a stored seq to delete). */
	private prune(source: SourceKey): void {
		const state = this.sources.get(source)
		if (state !== undefined && isFresh(state)) this.sources.delete(source)
	}

	/** How many sources the mirror tracks (tests: nothing leaks past `dropSource`). */
	get trackedSources(): number {
		return this.sources.size
	}

	/**
	 * Sources whose rows came from a persisted collection's storage and that have not delivered a
	 * snapshot yet: their rows are last session's, until the snapshot replaces them.
	 */
	restoredSources(): ReadonlyArray<SourceKey> {
		const restored: Array<SourceKey> = []
		for (const [source, state] of this.sources) if (state.origin === "restored") restored.push(source)
		return restored
	}

	/**
	 * A persisted collection resumes `source` after the seq it stored with its rows; anything else
	 * needs a snapshot. Waits for the restore, so the collection must start before its sources open.
	 */
	resumePoint(source: SourceKey): Promise<SyncSeq | null> | null | undefined {
		if (!this.concerns(source)) return undefined
		if (!this.expectsRestore) return null
		return this.hub.runtime.promise(
			Effect.map(Deferred.await(this.restored), () =>
				this.persistent ? (this.sources.get(source)?.seq ?? null) : null,
			),
		)
	}

	/**
	 * The stored rows of `source` are whole up to a stored seq: what the collection holds of it is
	 * last session's truth, no rows included.
	 */
	isRestoredWhole(source: SourceKey): boolean {
		return this.persistent && this.sources.get(source)?.seqRestored === true
	}

	onCommit(source: SourceKey, seq: SyncSeq): void {
		if (!this.concerns(source)) return
		const state = this.stateOf(source)
		state.seq = state.lossy ? undefined : seq
		this.markSeqDirty(state)
		this.prune(source)
	}

	/** Rows of `sources` did not reach the collection: stop storing where they resume. */
	private markLossy(sources: Iterable<SourceKey>): void {
		for (const source of sources) {
			const state = this.stateOf(source)
			state.lossy = true
			state.seqRestored = false
			if (state.seq !== undefined) {
				state.seq = undefined
				this.markSeqDirty(state)
			}
		}
	}

	private markSeqDirty(state: SourceState): void {
		if (!this.persistent) return
		state.seqDirty = true
		if (this.seqFlush === undefined && this.target !== null) {
			this.seqFlush = after(this.hub.runtime, SEQ_FLUSH_MS, () => this.flushSeqs())
		}
	}

	/** Stores the seqs in their own transaction, after every row write before them. */
	private flushSeqs(): void {
		this.seqFlush = undefined
		const target = this.target
		const metadata = target?.metadata
		const dirty = [...this.sources].filter(([, state]) => state.seqDirty)
		if (target === null || metadata === undefined || dirty.length === 0) return
		target.begin()
		for (const [source, state] of dirty) {
			if (state.seq === undefined) metadata.collection.delete(SEQ_PREFIX + source)
			else metadata.collection.set(SEQ_PREFIX + source, state.seq)
			state.seqDirty = false
			this.prune(source)
		}
		const receipt = target.commit()
		if (receipt !== true) {
			receipt.catch((cause: unknown) =>
				this.log("warning", "Could not store a persisted collection's seqs", {
					collectionId: this.collectionId,
					table: this.table,
					cause,
				}),
			)
		}
	}

	/** Rows `source` holds from the newest down to its window's start (all of them when unpaged). */
	loadedCount(source: SourceKey): number {
		const window = this.windows.get(source)
		let count = 0
		for (const row of this.rows.values()) {
			if (row.sources.has(source) && !isBelowWindow(window, row.cursor)) count++
		}
		return count
	}

	applyRun(source: SourceKey, reset: boolean, rows: SyncRunTable | undefined, info?: SyncRunInfo): void {
		if (reset && info?.kept !== undefined) {
			// Storage has all of the source up to its seq already, and those rows show.
			if (this.isRestoredWhole(source)) return
			// Older than the stream: a persisted collection must not resume past what replaced its rows.
			this.markLossy([source])
			this.stateOf(source).keptSeq = info.kept
		} else if (reset) {
			const state = this.stateOf(source)
			state.origin = "delivered"
			state.lossy = false
			state.keptSeq = undefined
		}
		this.applyRows(source, reset, rows, info)
		this.onRun?.(source, reset)
	}

	holds(source: SourceKey, key: string): boolean {
		return this.rows.get(key as TKey)?.sources.has(source) === true
	}

	private applyRows(
		source: SourceKey,
		reset: boolean,
		rows: SyncRunTable | undefined,
		info: SyncRunInfo | undefined,
	): void {
		/** Whether each touched key was present before this run. */
		const touched = new Map<TKey, boolean>()
		const changed = new Set<TKey>()
		const touch = (key: TKey) => {
			if (!touched.has(key)) touched.set(key, this.rows.has(key))
		}

		if (reset) {
			this.windows.delete(source)
			for (const [key, row] of this.rows) {
				if (!row.sources.has(source)) continue
				touch(key)
				row.sources.delete(source)
			}
		}
		if (info?.window !== undefined) this.windows.set(source, info.window)
		// A live change to a row past the window (an edit of an old message) is not held: it
		// would sit next to the window with the rows between them missing.
		const window = reset || info?.page === true ? undefined : this.windows.get(source)
		const isKept = info?.kept !== undefined
		for (const raw of rows?.upserts ?? []) {
			const cursor = cursorOfWire(raw)
			const decoded = this.decode(raw)
			if (Result.isFailure(decoded)) {
				const message = decoded.failure.message
				this.log("warning", "Skipping a synced row the schema cannot decode", {
					collectionId: this.collectionId,
					table: this.table,
					source,
					message,
				})
				PubSub.publishUnsafe(this.hub.events, {
					_tag: "SchemaError",
					collectionId: this.collectionId,
					table: this.table,
					source,
					message,
					row: raw,
				})
				this.markLossy([source])
				continue
			}
			const value = decoded.success
			const key = this.getKey(value)
			const row = this.rows.get(key)
			if (row?.sources.has(source) !== true && isBelowWindow(window, cursor)) continue
			touch(key)
			changed.add(key)
			if (row === undefined) this.rows.set(key, { value, sources: new Set([source]), cursor, isKept })
			else {
				// Another source's stream (or storage) gave the row: an earlier load's value is no news.
				if (!isKept || row.isKept || row.sources.size === 0) {
					row.value = value
					row.cursor = cursor
					row.isKept = isKept
				}
				row.sources.add(source)
			}
		}
		for (const deleted of rows?.deletes ?? []) {
			const key = deleted as TKey
			const row = this.rows.get(key)
			if (row === undefined) continue
			touch(key)
			row.sources.delete(source)
		}

		const writes: Array<ChangeMessageOrDeleteKeyMessage<T, TKey>> = []
		/** Rows whose sources changed while their value did not: only their stored sources change. */
		const moved: Array<TKey> = []
		for (const [key, existed] of touched) {
			const row = this.rows.get(key)
			if (row !== undefined && row.sources.size === 0) this.rows.delete(key)
			const exists = this.rows.has(key)
			if (existed && !exists) writes.push({ type: "delete", key })
			else if (!existed && exists) writes.push(this.upsert("insert", row!))
			else if (exists && changed.has(key)) writes.push(this.upsert("update", row!))
			else if (exists) moved.push(key)
		}
		this.emit(writes, moved, false, [source])
	}

	private upsert(type: "insert" | "update", row: MirrorRow<T>): ChangeMessageOrDeleteKeyMessage<T, TKey> {
		return this.persistent
			? { type, value: row.value, metadata: { sources: [...row.sources] } }
			: { type, value: row.value }
	}

	dropSource(source: SourceKey): void {
		const state = this.sources.get(source)
		const hadSeq = state?.seq !== undefined
		// Back to knowing nothing of it, but a stored seq still to delete.
		if (state !== undefined) Object.assign(state, freshSourceState(), { seqDirty: state.seqDirty })
		this.applyRows(source, true, undefined, undefined)
		if (state !== undefined && hadSeq) this.markSeqDirty(state)
		this.prune(source)
	}

	/**
	 * TanStack started syncing: hand it every row held so far. In a persisted collection (`eager`
	 * only) the stored rows are restored first, each for the sources that held it and have not
	 * delivered a snapshot this session; resolves whether any row is held then.
	 */
	attach(params: SyncParams<T, TKey>, restore: boolean): Promise<boolean> | undefined {
		const persistence =
			restore && params.metadata !== undefined
				? validateSyncPersistenceCapability<TKey>(params.metadata.persistence)
				: null
		if (persistence === null) {
			this.target = params
			// A snapshot where storage was given up on: it may have put rows in the collection by then.
			this.emit(
				[...this.rows.values()].map((row) => this.upsert("insert", row)),
				[],
				this.expectsRestore,
			)
			this.settleRestored("restored")
			return undefined
		}
		this.persistent = true
		this.storage = "restoring"
		const attachment = this.attachment
		const storedSeqs = params.metadata?.collection.list(SEQ_PREFIX) ?? []
		// TanStack hydrated the stored values itself; the scan reads only each row's sources.
		const hydrated = params.collection.base
		// Settled at the end in any case: a detached restore does nothing else, and no source waits for it.
		return persistence
			.hydrateBaseline()
			.then(() => persistence.scanPersistedRows({ metadataOnly: true }))
			.then((rows) => {
				if (attachment !== this.attachment) return false
				// Read now, not before the restore: rows a source delivered while it ran are held here, and
				// only this hands them to the collection.
				const heldLive = this.rows.size > 0
				this.dropOutdatedKept(storedSeqs)
				const keptAll = this.restore(rows, (key) => hydrated.get(key))
				for (const { key, value } of storedSeqs) {
					const source = key.slice(SEQ_PREFIX.length) as SourceKey
					const state = this.sources.get(source)
					if (
						typeof value === "number" &&
						state?.origin !== "delivered" &&
						state?.seq === undefined
					) {
						const restored = this.stateOf(source)
						restored.seq = value as SyncSeq
						restored.seqRestored = true
					}
				}
				this.target = params
				// Unless the collection holds just the stored rows, a snapshot: the mirror's rows replace
				// them (the stored rows of sources that delivered since go).
				if (heldLive || !keptAll) {
					this.emit(
						[...this.rows.values()].map((row) => this.upsert("insert", row)),
						[],
						true,
					)
				}
				// The stored seqs follow what the mirror holds now (a source dropped since loses its own).
				for (const { key } of storedSeqs) {
					const source = key.slice(SEQ_PREFIX.length) as SourceKey
					this.markSeqDirty(this.stateOf(source))
				}
				for (const [source, state] of this.sources)
					if (state.seq !== undefined) this.markSeqDirty(state)
				this.settleRestored("restored")
				return this.rows.size > 0
			})
			.catch((cause: unknown) => {
				if (attachment !== this.attachment) return false
				this.log("error", "Could not restore a persisted collection's rows", {
					collectionId: this.collectionId,
					table: this.table,
					cause,
				})
				// Before the sources read where to resume: a stored seq would skip the rows lost here.
				this.target = null
				this.forgetStorage()
				this.settleRestored("failed")
				return false
			})
			.finally(() => Deferred.doneUnsafe(this.restored, Effect.void))
	}

	/**
	 * Drops the kept rows of each source storage holds up to a later seq: one that storage lacks was
	 * deleted since, and stored again under that seq it would stay (the source resumes past the delete).
	 */
	private dropOutdatedKept(
		storedSeqs: ReadonlyArray<{ readonly key: string; readonly value: unknown }>,
	): void {
		for (const { key: seqKey, value: storedSeq } of storedSeqs) {
			const source = seqKey.slice(SEQ_PREFIX.length) as SourceKey
			const keptSeq = this.sources.get(source)?.keptSeq
			if (keptSeq === undefined || typeof storedSeq !== "number" || keptSeq >= storedSeq) continue
			for (const [key, row] of this.rows) {
				if (row.sources.delete(source) && row.sources.size === 0) this.rows.delete(key)
			}
		}
	}

	/**
	 * Restores the stored rows' sources (values from `valueOf`); whether it kept every row as stored.
	 * Every row is revived before the first is restored: one that throws must leave the mirror as it
	 * was, or `forgetStorage` would drop what a source showed meanwhile along with the restored rows.
	 */
	private restore(
		rows: ReadonlyArray<SyncPersistenceScannedRow<TKey>>,
		valueOf: (key: TKey) => T | undefined,
	): boolean {
		let keptAll = true
		const revived = rows.map(({ key, metadata }) => {
			const kept = valueOf(key)
			const value = kept === undefined ? undefined : this.reviveStored(kept)
			return { key, stored: sourcesOfMetadata(metadata), kept, value }
		})
		for (const { key, stored, kept, value } of revived) {
			const sources = stored.filter((source) => this.sources.get(source)?.origin !== "delivered")
			// A revived row replaces the one TanStack hydrated, as a changed one would.
			if (sources.length < stored.length || value === undefined || value !== kept) keptAll = false
			if (sources.length === 0 || value === undefined) continue
			const row = this.rows.get(key)
			if (row === undefined) {
				this.rows.set(key, { value, sources: new Set(sources), cursor: undefined, isKept: false })
			} else {
				keptAll = false
				// Its value goes back to storage under the stored seqs, so it must not be from before them.
				if (row.isKept) {
					row.value = value
					row.isKept = false
				}
				for (const source of sources) row.sources.add(source)
			}
			for (const source of sources) this.stateOf(source).origin = "restored"
		}
		return keptAll
	}

	detach(): void {
		this.attachment++
		cancel(this.seqFlush)
		this.seqFlush = undefined
		this.target = null
		this.pendingReceipt = undefined
	}

	/** `true` when every write is visible, else a promise for the last pending commit. */
	visible(): true | Promise<void> {
		return this.pendingReceipt ?? true
	}

	/** `sources`: whose rows the writes carry (all of them when omitted), lossy if they fail. */
	private emit(
		writes: ReadonlyArray<ChangeMessageOrDeleteKeyMessage<T, TKey>>,
		moved: ReadonlyArray<TKey> = [],
		snapshot = false,
		sources?: ReadonlyArray<SourceKey>,
	): void {
		const lost = () =>
			this.markLossy(
				sources ??
					[...this.sources]
						.filter(([, state]) => state.seq !== undefined || state.origin === "restored")
						.map(([source]) => source),
			)
		const target = this.target
		if (target === null) return
		if (!this.persistent) moved = []
		if (!snapshot && writes.length === 0 && moved.length === 0) return
		target.begin(snapshot ? { snapshot: true } : undefined)
		const written = this.hub.runtime.run(
			Effect.result(
				Effect.try(() => {
					for (const write of writes) target.write(write)
					for (const key of moved) {
						const row = this.rows.get(key)
						if (row !== undefined) target.metadata?.row.set(key, { sources: [...row.sources] })
					}
				}),
			),
		)
		if (Result.isFailure(written)) {
			this.log("error", "Sync write rejected", {
				collectionId: this.collectionId,
				table: this.table,
				cause: written.failure.cause,
			})
			lost()
		}
		const receipt = target.commit()
		if (receipt === true) return
		const pending: Promise<void> = receipt.then(
			() => {
				if (this.pendingReceipt === pending) this.pendingReceipt = undefined
			},
			(cause: unknown) => {
				if (this.pendingReceipt === pending) this.pendingReceipt = undefined
				this.log("warning", "Sync commit was not applied", {
					collectionId: this.collectionId,
					table: this.table,
					cause,
				})
				lost()
			},
		)
		this.pendingReceipt = pending
	}
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

/**
 * Effect-based utilities on every collection.
 */
export interface EffectDbCollectionUtils extends UtilsRecord {
	/**
	 * Waits until the write at `txid` (`"<kind>:<id>:<seq>"`, an RPC result's `transactionId`) has
	 * synced: that source's stream passed `seq`. Opens the source transiently if nothing holds it.
	 */
	readonly awaitSeqEffect: (
		txid: string,
		timeout?: number,
	) => Effect.Effect<boolean, TxIdTimeoutError | InvalidTxIdError | AwaitTxIdError>
	/** Promise version of {@link awaitSeqEffect}. */
	readonly awaitSeq: (txid: string, timeout?: number) => Promise<boolean>
	/**
	 * Holds `channel:<id>` open for each id for the enclosing scope and waits until each has its
	 * snapshot. For callers whose queries cannot name the channels (e.g. the notifications inbox).
	 */
	readonly ensureChannels: (
		channelIds: Iterable<string>,
	) => Effect.Effect<void, SyncSourceTerminalError, Scope.Scope>
	/** Promise version of {@link ensureChannels}: call `release` when done. */
	readonly retainChannels: (channelIds: Iterable<string>) => SyncRetention
	/**
	 * Loads one page of the channel's history older than what is held (a paged table, e.g.
	 * `messages`). Resolves `true` while older rows remain.
	 */
	readonly loadOlder: (channelId: string, limit?: number) => Promise<boolean>
	/**
	 * Keeps at least `count` of the channel's newest rows loaded, paging as needed, until released;
	 * a reset re-requests the pages. It does not open the source: it applies once a snapshot is in.
	 * `Infinity` holds the whole history.
	 */
	readonly retainHistory: (channelId: string, count: number) => HistoryDemand
	/**
	 * Loads the channel's rows with `ids` (e.g. reply targets older than the window) and keeps them
	 * loaded, re-asking after a reset, until released. Held or missing ids are not re-asked; a source
	 * that does not answer `LoadByIds` gets nothing. It does not open the source.
	 */
	readonly loadByIds: (channelId: string, ids: ReadonlyArray<string>) => HistoryDemand
	/** How much of the channel's history is held; `undefined` when the source does not page it. */
	readonly historyOf: (channelId: string) => HistoryState | undefined
	readonly hub: SyncHub
}

export interface DoCollectionConfig<T extends object, TKey extends string | number = string | number> {
	/** Unique identifier for the collection; defaults to `table`. */
	readonly id?: string
	/** The table name in `Rows` frames. */
	readonly table: string
	/** Decodes synced rows (JSON encoding) and validates local mutations. */
	readonly schema: Schema.Schema<T>
	/** Rewrites a synced row before `schema` decodes it. */
	readonly parseRow?: (row: unknown) => unknown
	/**
	 * Fixes a row restored from a persisted collection's storage, which `schema` does not decode
	 * (e.g. a timestamp stored as text back into a `Date`). Returns the row itself when it is fine.
	 */
	readonly reviveStored?: (row: T) => T
	/** Must equal the server's `pk` for the row (its `id`, or key columns joined with `:`). */
	readonly getKey: (item: T) => TKey
	readonly hub: SyncHub
	readonly sources: CollectionSources
	readonly gcTime?: number
	readonly startSync?: boolean
	readonly autoIndex?: "off" | "eager"
	readonly compare?: (x: T, y: T) => number
	/**
	 * The options are wrapped in a persistence (`createEffectCollection`'s `wrap`): sources the
	 * collection holds resume after the seq stored with its rows instead of asking for a snapshot.
	 */
	readonly persisted?: boolean
	/**
	 * How long a persisted collection's restore may go on once its sources answered: past it the
	 * collection shows their rows and stores nothing until the next load. @default 5000
	 */
	readonly restoreGraceMs?: number
}

const DEFAULT_TIMEOUT = 30_000

/** `local:<seq>`: a write position no source streams. */
const LOCAL_POSITION = /^local:\d+$/

/**
 * TanStack DB collection options for a table synced from Durable Object sources.
 *
 * - Sources as a list or {@link SourceSet}: syncs eagerly and is ready once every current source
 *   has delivered its snapshot (or refused).
 * - {@link ChannelPartition}: `on-demand`; each subset predicate's channel ids open `channel:<id>`
 *   until the subset unloads. A subset whose predicate names no channel loads nothing and resolves
 *   at once; use `utils.ensureChannels` to load such rows explicitly.
 */
export function doCollectionOptions<T extends object, TKey extends string | number = string | number>(
	config: DoCollectionConfig<T, TKey>,
): DoCollectionOptions<T, TKey> {
	return buildOptions(config).options
}

/** {@link doCollectionOptions}, with the mirror its sync runs on. */
function buildOptions<T extends object, TKey extends string | number>(config: DoCollectionConfig<T, TKey>) {
	const { hub, sources, table } = config
	const id = config.id ?? table
	// Domain models never carry decoding services; narrow the type so `decodeUnknownResult` accepts it.
	const decodeSchema = Schema.decodeUnknownResult(config.schema as unknown as Schema.Codec<T, unknown>)
	const parseRow = config.parseRow
	const decode: typeof decodeSchema = parseRow
		? (row, options) => decodeSchema(parseRow(row), options)
		: decodeSchema
	const mirror = new SourceMirror<T, TKey>(
		table,
		id,
		decode,
		config.getKey,
		hub,
		config.persisted === true,
		config.reviveStored,
	)
	mirror.concerns = isChannelPartition(sources)
		? (source) => source.startsWith("channel:")
		: isSourceSet(sources)
			? (source) => sources.get()?.includes(source) ?? false
			: (source) => sources.includes(source)
	const history = new HistoryPager(hub, mirror)
	mirror.onRun = (source, reset) => history.onRun(source, reset)
	// `Ready` says whether the source answers `LoadByIds`; it comes after the run it closes.
	hub.subscribeStatus((source, status) => {
		if (status.state === "ready") history.pump(source)
	})
	// Registered now, not when TanStack starts syncing, so rows from sources other collections
	// opened are already held when this collection's sync starts.
	hub.registerSink(mirror)

	const awaitSeq = (txid: string, timeout: number = DEFAULT_TIMEOUT): Promise<boolean> => {
		// Written off any object (the api Worker's directory path): no source confirms it.
		if (typeof txid === "string" && LOCAL_POSITION.test(txid)) return Promise.resolve(true)
		const position = typeof txid === "string" ? parseWritePosition(txid) : undefined
		if (position === undefined) {
			return Promise.reject(
				new InvalidTxIdError({
					message: `Expected a write position "<kind>:<id>:<seq>", got ${JSON.stringify(txid)}`,
					receivedType: typeof txid,
				}),
			)
		}
		return hub.awaitSeq(position, timeout).then(() => true)
	}

	const awaitSeqEffect = (
		txid: string,
		timeout: number = DEFAULT_TIMEOUT,
	): Effect.Effect<boolean, TxIdTimeoutError | InvalidTxIdError | AwaitTxIdError> =>
		Effect.tryPromise({
			try: () => awaitSeq(txid, timeout),
			catch: (error) => {
				if (error instanceof TxIdTimeoutError || error instanceof InvalidTxIdError) return error
				return new AwaitTxIdError({
					message: `awaitSeq failed for ${txid}: ${error instanceof Error ? error.message : String(error)}`,
					txid: String(txid),
					collectionId: id,
					cause: error,
				})
			},
		}).pipe(
			Effect.withSpan("EffectDbCollection.awaitSeq", {
				attributes: { collectionId: id, txid, timeout },
			}),
		)

	const channelSources = (channelIds: Iterable<string>) =>
		[...channelIds].map((c) => sourceKey("channel", c))

	const utils: EffectDbCollectionUtils = {
		awaitSeqEffect,
		awaitSeq,
		ensureChannels: (channelIds) => ensureSources(hub, channelSources(channelIds)),
		retainChannels: (channelIds) => hub.retain(channelSources(channelIds)),
		loadOlder: (channelId, limit) => history.loadOlder(sourceKey("channel", channelId), limit),
		retainHistory: (channelId, count) => history.demand(sourceKey("channel", channelId), count),
		historyOf: (channelId) => history.state(sourceKey("channel", channelId)),
		loadByIds: (channelId, ids) => history.demandIds(sourceKey("channel", channelId), ids),
		hub,
	}

	const sync: SyncConfig<T, TKey>["sync"] = isChannelPartition(sources)
		? (params) => syncPartitioned(params, sources, hub, mirror, history)
		: (params) => syncSourced(params, sources, hub, mirror)

	const options = {
		id,
		getKey: config.getKey,
		// Effect Schemas are Standard Schemas: local inserts and updates are validated with it.
		schema: Schema.toStandardSchemaV1(config.schema as unknown as Schema.Codec<T, T>) as never,
		sync: { sync, rowUpdateMode: "full" },
		syncMode: isChannelPartition(sources) ? "on-demand" : "eager",
		autoIndex: config.autoIndex ?? "eager",
		defaultIndexType: BTreeIndex,
		...(config.gcTime === undefined ? {} : { gcTime: config.gcTime }),
		...(config.startSync === undefined ? {} : { startSync: config.startSync }),
		...(config.compare === undefined ? {} : { compare: config.compare }),
		utils,
	} as DoCollectionOptions<T, TKey>
	return { options, mirror }
}

const sourceSetOf = (sources: ReadonlyArray<SourceKey> | SourceSet): SourceSet =>
	isSourceSet(sources) ? sources : { get: () => sources, subscribe: () => () => {} }

/**
 * A persisted collection's sync: `persisted` (the persistence around {@link syncSourced}) until its
 * storage proves unusable. The persistence holds every write back while a read of its own is
 * running, so a read that fails or never ends would leave the collection loading, or empty, with
 * its sources' rows at hand. Then it is stopped, and the collection syncs without storage until the
 * next load: its rows show, and neither they nor their seq are stored.
 *
 * A restore still running is not given up before the sources answered themselves: rows kept from an
 * earlier load can show for them by then, but storage may hold more. One that failed has nothing
 * more to give, so the kept rows are enough to go on with: waiting for the sources would leave the
 * collection loading for as long as the user is offline.
 *
 * That is still so for a restore that never ends while the sources show only kept rows: offline, the
 * collection stays loading until one of the two answers. Nothing here tells such a restore from a slow
 * one, and giving up a slow one would hide what storage holds. It takes a hub with `snapshots` and a
 * persisted collection over the same source.
 */
function syncPersisted<T extends object, TKey extends string | number>(
	params: SyncParams<T, TKey>,
	persisted: SyncConfig<T, TKey>["sync"],
	sources: ReadonlyArray<SourceKey> | SourceSet,
	hub: SyncHub,
	mirror: SourceMirror<T, TKey>,
	graceMs: number,
) {
	const set = sourceSetOf(sources)
	/** Holds the sources open where the persistence never got to starting the sync that does. */
	let held: SyncRetention | undefined
	let opening: Fiber.Fiber<void> | undefined
	let grace: Fiber.Fiber<void> | undefined
	let watching = true

	const hold = () => {
		const before = held
		held = hub.retain(set.get() ?? [])
		before?.release()
	}
	const stopWatching = () => {
		watching = false
		cancel(opening)
		cancel(grace)
		unsubscribeSet()
		unsubscribeStatus()
		mirror.onStorage = undefined
		held?.release()
	}
	/** The sources are known, and each of them answered: its own snapshot is in, or it stopped. */
	const haveAnswered = () => {
		const current = set.get()
		return current !== undefined && hub.isDelivered(current)
	}
	const stopGrace = () => {
		cancel(grace)
		grace = undefined
	}
	const goOnWithoutStorage = () => {
		if (!watching) return
		if (mirror.storage === "restoring") {
			log(hub.runtime, "error", "A persisted collection's storage did not answer", {
				collectionId: params.collection.id,
				table: mirror.table,
			})
		}
		// Over the change of syncs, or a source could close and drop what it delivered.
		const over = hub.retain(set.get() ?? [])
		stopWatching()
		// Not waited for: it can wait on the read that never ends.
		void Promise.resolve(cleanup?.()).catch((cause: unknown) =>
			log(hub.runtime, "warning", "Could not stop a collection's persistence", {
				collectionId: params.collection.id,
				cause,
			}),
		)
		isPersisted = false
		mirror.forgetStorage()
		cleanup = syncSourced(params, sources, hub, mirror, false).cleanup
		over.release()
	}
	const check = () => {
		if (!watching) return
		if (mirror.storage === "restored") return stopWatching()
		if (set.get() !== undefined) {
			opening ??= after(hub.runtime, hub.resumeTimeoutMs, () => {
				hold()
				check()
			})
		}
		if (mirror.storage === "failed") {
			const current = set.get()
			if (current !== undefined && hub.isSettled(current)) goOnWithoutStorage()
			return
		}
		if (!haveAnswered()) return stopGrace()
		grace ??= after(hub.runtime, graceMs, () => {
			grace = undefined
			if (haveAnswered()) goOnWithoutStorage()
		})
	}

	mirror.storage = "restoring"
	const unsubscribeSet = set.subscribe(() => {
		if (held !== undefined && watching) hold()
		// Another set (an org joined or left, a sign-out) gets the whole grace.
		stopGrace()
		check()
	})
	const unsubscribeStatus = hub.subscribeStatus(check)
	mirror.onStorage = check
	const result = persisted(params)
	const running = typeof result === "function" ? { cleanup: result } : (result ?? {})
	const { loadSubset } = running
	let cleanup = running.cleanup
	let isPersisted = true
	check()

	return {
		...running,
		...(loadSubset === undefined
			? {}
			: { loadSubset: (options: LoadSubsetOptions) => (isPersisted ? loadSubset(options) : true) }),
		cleanup: () => {
			if (watching) stopWatching()
			return cleanup?.()
		},
	}
}

function syncSourced<T extends object, TKey extends string | number>(
	params: SyncParams<T, TKey>,
	sources: ReadonlyArray<SourceKey> | SourceSet,
	hub: SyncHub,
	mirror: SourceMirror<T, TKey>,
	/** Off once the collection goes on without its storage (`syncPersisted`). */
	restore = true,
) {
	const set = sourceSetOf(sources)
	const leases = new Map<SourceKey, { release(): void }>()
	let ready = false
	let active = true
	let isRestored = false

	/**
	 * A source counts once it answered, or once storage gave back all it held of it. TanStack's
	 * `markReady` is one-way, so a source added later (an org the user just joined) does not make
	 * the collection loading again; what must know the current set answered asks
	 * `hub.isSettled(set.get())` (the app's `orgSourcesSettled`).
	 */
	const checkReady = () => {
		if (ready || !active) return
		// Until the restore is done, rows a source delivered wait in the mirror: ready would say none.
		if (restored !== undefined && !isRestored) return
		const current = set.get()
		if (current === undefined) return
		if (
			current.every(
				(source) => hub.isSettled([source]) || (isRestored && mirror.isRestoredWhole(source)),
			)
		) {
			ready = true
			params.markReady()
		}
	}
	/**
	 * Drops the restored rows nothing else would: those of a source the set no longer has (an org left
	 * since) that was never opened, or that refused the user while the restore ran. A source still open
	 * keeps its rows until the hub closes it: back in the set before that, it goes on with changes only.
	 */
	const dropUnwanted = () => {
		const current = set.get()
		if (current === undefined) return
		const wanted = new Set(current)
		for (const source of mirror.restoredSources()) {
			const connection = hub.connectionOf(source)
			const isGone = connection === undefined ? !wanted.has(source) : connection.error !== undefined
			if (isGone) mirror.dropSource(source)
		}
	}
	const reconcile = () => {
		if (!active) return
		dropUnwanted()
		const wanted = new Set(set.get() ?? [])
		for (const [source, lease] of leases) {
			if (wanted.has(source)) continue
			lease.release()
			leases.delete(source)
		}
		for (const source of wanted) {
			if (!leases.has(source)) leases.set(source, hub.acquireKey(source))
		}
		checkReady()
	}

	const restored = mirror.attach(params, restore)
	const unsubscribeSet = set.subscribe(reconcile)
	const unsubscribeStatus = hub.subscribeStatus(checkReady)
	reconcile()
	// Stored rows show at once; each source's snapshot replaces its rows as it arrives.
	restored?.then((hasRows) => {
		// A restore that failed is `syncPersisted`'s to go on from.
		if (!active || mirror.storage === "failed") return
		isRestored = true
		dropUnwanted()
		if (hasRows && !ready) {
			ready = true
			params.markReady()
		}
		checkReady()
	})

	return {
		cleanup: () => {
			active = false
			unsubscribeSet()
			unsubscribeStatus()
			for (const lease of leases.values()) lease.release()
			leases.clear()
			mirror.detach()
		},
	}
}

function syncPartitioned<T extends object, TKey extends string | number>(
	params: SyncParams<T, TKey>,
	partition: ChannelPartition,
	hub: SyncHub,
	mirror: SourceMirror<T, TKey>,
	history: HistoryPager,
) {
	const subsets = new Map<LoadSubsetOptions, { release(): void }>()
	const unload = (options: LoadSubsetOptions) => {
		subsets.get(options)?.release()
		subsets.delete(options)
	}
	const visible = () => {
		const receipt = mirror.visible()
		return receipt === true ? undefined : receipt
	}

	mirror.attach(params, false)
	// Readiness is per subset: each `loadSubset` promise resolves when its channels are loaded.
	params.markReady()

	return {
		loadSubset: (options: LoadSubsetOptions): true | Promise<void> => {
			const channelIds = extractPartitionValues(options.where, partition.field)
			// Nothing to derive a channel from (e.g. a join on `id`): load nothing.
			if (channelIds === undefined || channelIds.length === 0) return true
			if (options.signal?.aborted) return true
			unload(options)
			const sources = channelIds.map((channelId) => sourceKey("channel", channelId))
			const retention = hub.retain(sources)
			const demands: Array<HistoryDemand> = []
			let released = false
			subsets.set(options, {
				release: () => {
					released = true
					retention.release()
					for (const demand of demands) demand.release()
				},
			})
			options.signal?.addEventListener("abort", () => unload(options), { once: true })
			// An ordered window (`limit` rows after `offset`) past the snapshot pages older history in.
			const wanted = options.limit === undefined ? undefined : (options.offset ?? 0) + options.limit
			if (wanted === undefined && retention.isSettled()) return mirror.visible()
			// A refused channel resolves too: it simply has no rows for this principal.
			return retention.settled.then(() => {
				if (wanted === undefined || released) return visible()
				for (const source of sources) demands.push(history.demand(source, wanted))
				return Promise.all(demands.map((demand) => demand.settled)).then(visible)
			})
		},
		unloadSubset: unload,
		cleanup: () => {
			for (const retention of subsets.values()) retention.release()
			subsets.clear()
			mirror.detach()
		},
	}
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

/**
 * A collection created with Effect-native utilities.
 */
export type EffectCollection<T extends object, TKey extends string | number = string | number> = Collection<
	T,
	TKey
> & {
	utils: EffectDbCollectionUtils
}

/** {@link doCollectionOptions}' result. */
export type DoCollectionOptions<T extends object, TKey extends string | number> = CollectionConfig<
	T,
	TKey,
	never,
	EffectDbCollectionUtils
> & {
	id: string
	utils: EffectDbCollectionUtils
}

/**
 * Creates a collection synced from Durable Object sources. `wrap` decorates the options, e.g.
 * `(options) => persistedCollectionOptions({ ...options, persistence, schemaVersion })` to keep the
 * rows in local storage (`eager` sources only): the stored rows show at once on the next load, and
 * each source resumes after the seq stored with them (or its snapshot replaces them). Every
 * collection that holds a source must be persisted for it to resume; one that keeps nothing makes
 * the source send a snapshot.
 *
 * @example
 * ```typescript
 * const channelCollection = createEffectCollection({
 *   table: "channels",
 *   schema: Channel.Schema,
 *   getKey: (row) => row.id,
 *   hub,
 *   sources: orgSources,
 * })
 * const messageCollection = createEffectCollection({
 *   table: "messages",
 *   schema: Message.Schema,
 *   getKey: (row) => row.id,
 *   hub,
 *   sources: channelPartition(),
 * })
 * ```
 */
export function createEffectCollection<T extends object, TKey extends string | number = string | number>(
	config: DoCollectionConfig<T, TKey>,
	wrap?: (options: DoCollectionOptions<T, TKey>) => object,
): EffectCollection<T, TKey> {
	// A persisted collection restores before its sources open (their resume point waits for it), so
	// it starts now and is never collected.
	const { options, mirror } = buildOptions(
		wrap === undefined
			? config
			: { ...config, persisted: true, startSync: config.startSync ?? true, gcTime: config.gcTime ?? 0 },
	)
	if (wrap === undefined) return tanstackCreateCollection<T, TKey, EffectDbCollectionUtils>(options)
	// SAFETY: `wrap` decorates these options (a persistence wrapper keeps `sync`, `getKey` and `utils`).
	const wrapped = wrap(options) as CollectionConfig<T, TKey, never, EffectDbCollectionUtils>
	const { sources } = config
	if (!isChannelPartition(sources)) {
		const persisted = wrapped.sync.sync
		// Set in place: the persistence ties its options to the object it returned.
		wrapped.sync = {
			...wrapped.sync,
			sync: (params) =>
				syncPersisted(
					params,
					persisted,
					sources,
					config.hub,
					mirror,
					config.restoreGraceMs ?? RESTORE_GRACE_MS,
				),
		}
	}
	return tanstackCreateCollection<T, TKey, EffectDbCollectionUtils>(wrapped) as EffectCollection<T, TKey>
}
