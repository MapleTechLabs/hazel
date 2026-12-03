/**
 * The home screen widget's side in the script: while the app runs, it tells the shell which of the
 * user's notifications were read lately and how many unread ones make a sound (the badge's count, as
 * the API's push counts them). The shell keeps them in the widget's inbox (`Shared/WidgetInbox.swift`):
 * read notifications leave the widget, and the pushes themselves fill it (`NotificationService/`).
 * It names the read ones, not the unread: a cache from before a push came never drops that push.
 */
import { ClientData } from "@hazel/client-data"
import type { NotificationId } from "@hazel/schema"
import { Effect, Stream } from "effect"
import { appShell } from "./shell"

interface NotificationRow {
	readonly id: NotificationId
	readonly readAt: Date | string | null
	readonly silent?: boolean | undefined
}

/** How far back read notifications are named: the inbox drops items older than this itself. */
export const READ_WINDOW_MS = 14 * 24 * 3600 * 1000

/** What the widget is told: the ids read within the window, and the unread that are not silent. */
export const widgetSync = (rows: ReadonlyArray<NotificationRow>, now: number) => {
	const read: Array<string> = []
	let count = 0
	for (const row of rows) {
		if (row.readAt === null) {
			if (row.silent !== true) count++
		} else if (new Date(row.readAt).getTime() >= now - READ_WINDOW_MS) read.push(row.id)
	}
	return { read, count }
}

/** Runs while the shell is mounted; each change to the user's notifications is one call. */
export const syncWidget = Effect.gen(function* () {
	const widget = appShell().widget
	if (widget === undefined) return
	const data = yield* ClientData
	yield* data
		.liveQueryStream<NotificationRow, ReturnType<typeof widgetSync>>(
			(q) => q.from({ notification: data.collections.notificationCollection }),
			(rows) => widgetSync(rows, Date.now()),
		)
		.pipe(
			Stream.changesWith((a, b) => a.count === b.count && a.read.join() === b.read.join()),
			Stream.runForEach(({ read, count }) => Effect.sync(() => widget.sync(read, count))),
		)
})

/** No session: nothing of the last account stays on the home screen. */
export const clearWidget = Effect.sync(() => appShell().widget?.signedOut())
