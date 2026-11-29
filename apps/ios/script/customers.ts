/**
 * What the Customers pages ask of the phone: their queue keys, and the list's CSV export.
 *
 * - `QueueKeyboard`: the web's single-key queue shortcuts (j/k, e, s, ...) need a hardware keyboard
 *   listener the phone does not have; every action they reach is a button or a row's menu on the
 *   page, so the phone listens to no keys.
 * - `SaveTextFile`: the browser's download becomes the system share sheet (`Hazel/ShareFile.swift`),
 *   which saves the file to Files or sends it on.
 */
import { SaveTextFile } from "@hazel/shared-screens/customers/pages/list/ListPage"
import { QueueKeyboard } from "@hazel/shared-screens/customers/queue/keys"
import { Effect, Layer, Stream } from "effect"
import { appShell } from "./shell"

export const queueKeyboardLayer = Layer.succeed(
	QueueKeyboard,
	QueueKeyboard.of({ listen: () => Stream.never }),
)

export const saveTextFileLayer = Layer.succeed(
	SaveTextFile,
	SaveTextFile.of({
		save: ({ filename, text }) => Effect.sync(() => appShell().shareFile(filename, text)),
	}),
)

export const customersLayer = Layer.mergeAll(queueKeyboardLayer, saveTextFileLayer)
