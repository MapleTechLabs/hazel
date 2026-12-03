/**
 * The home screen widget's side in the script: while the app runs, it tells the shell which of the
 * user's notifications were read lately and how many unread ones make a sound (the badge's count, as
 * the API's push counts them). The shell keeps them in the widget's inbox (`Shared/WidgetInbox.swift`):
 * read notifications leave the widget, and the pushes themselves fill it (`NotificationService/`).
 *
 * It names the read ones, not the unread: a cache from before a push came never drops that push. Once
 * the user's source has its snapshot from the server, it also names every notification there is, so
 * the ones a read channel deleted (`user.clearChannelNotifications` deletes, it does not mark) leave.
 */
import { ClientData } from "@hazel/client-data"
import type { NotificationId } from "@hazel/schema"
import { Effect, Queue, Stream } from "effect"
import { appShell } from "./shell"

interface NotificationRow {
	readonly id: NotificationId
	readonly readAt: Date | string | null
	readonly silent?: boolean | undefined
}

/** How much earlier than the mapper's clock rows count as read: they were read just before it. */
export const READ_MARGIN_MS = 1000

/** How far back read notifications are named: the inbox drops items older than this itself. */
export const READ_WINDOW_MS = 14 * 24 * 3600 * 1000

/**
 * What the widget is told: the ids read within the window, the unread that are not silent, and,
 * when the rows are the server's (`fresh`), every id there is; `null` while they may be a cache's.
 * `takenAt` is when the rows were read: a push the inbox got after it is news the rows lack.
 */
export const widgetSync = (rows: ReadonlyArray<NotificationRow>, now: number, fresh: boolean) => {
	const read: Array<string> = []
	let count = 0
	for (const row of rows) {
		if (row.readAt === null) {
			if (row.silent !== true) count++
		} else if (new Date(row.readAt).getTime() >= now - READ_WINDOW_MS) read.push(row.id)
	}
	return { read, count, present: fresh ? rows.map((row) => row.id) : null, takenAt: now }
}

type WidgetSync = ReturnType<typeof widgetSync>

const sameSync = (a: WidgetSync, b: WidgetSync) =>
	a.count === b.count && a.read.join() === b.read.join() && a.present?.join() === b.present?.join()

/** Runs while the shell is mounted; each change to the notifications, or to their source, is one call. */
export const syncWidget = Effect.gen(function* () {
	const widget = appShell().widget
	if (widget === undefined) return
	const data = yield* ClientData
	const fresh = () => {
		const sources = data.userSources.get()
		return sources !== undefined && data.syncHub.isSettled(sources)
	}
	// Each emission keeps when its rows were read: a status event later reuses them as they were. The
	// time is a second early, so a push written while the rows were being read counts as newer.
	const rows = data.liveQueryStream<
		NotificationRow,
		{ readonly rows: ReadonlyArray<NotificationRow>; readonly at: number }
	>(
		(q) => q.from({ notification: data.collections.notificationCollection }),
		(rows) => ({ rows, at: Date.now() - READ_MARGIN_MS }),
	)
	// The source settling (its snapshot in) changes `fresh` with no row changing.
	const statuses = Stream.concat(
		Stream.succeed(undefined),
		Stream.callback<void>((queue) =>
			Effect.acquireRelease(
				Effect.sync(() => data.syncHub.subscribeStatus(() => Queue.offerUnsafe(queue, undefined))),
				(unsubscribe) => Effect.sync(unsubscribe),
			).pipe(Effect.flatMap(() => Effect.never)),
		),
	)
	yield* Stream.zipLatest(rows, statuses).pipe(
		Stream.map(([{ rows, at }]) => widgetSync(rows, at, fresh())),
		Stream.changesWith(sameSync),
		Stream.runForEach(({ read, count, present, takenAt }) =>
			Effect.sync(() => widget.sync(read, count, present, takenAt)),
		),
	)
})

/** No session: nothing of the last account stays on the home screen. */
export const clearWidget = Effect.sync(() => appShell().widget?.signedOut())
