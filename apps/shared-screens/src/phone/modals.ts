import type { Tessera } from "@hazel/ui/vocabulary/index"
import type { Session } from "../app/session"
import type { PhoneShellModel } from "./PhoneShell"
import { CustomerRawDataModal } from "../customers/modals/CustomerRawDataModal"
import { DeleteMessageModal } from "../modals/DeleteMessageModal"
import { CreateDmModal } from "../modals/CreateDmModal"
import { FeedbackModal } from "../modals/FeedbackModal"
import { SetStatusModal } from "../modals/SetStatusModal"

/** Each opening gets its own component and close callback. A delayed dismissal
 * can only close the instance that originally requested it. */
export const phoneModal = <Msg>(
	h: Tessera.H<Msg>,
	shown: NonNullable<PhoneShellModel["modal"]>,
	session: Session,
	nowMs: number,
	close: (instance: number) => Msg,
) => {
	const key = `modal:${shown.instance}`
	const onEmit = { RequestedClose: () => close(shown.instance) }
	if (shown.modal === "CreateDm") {
		const props = shown.userId ? { session, initialUserId: shown.userId } : { session }
		return CreateDmModal(h, { key, props, onEmit })
	}
	if (shown.modal === "CustomerRawData")
		return CustomerRawDataModal(h, { key, props: { json: shown.json }, onEmit })
	if (shown.modal === "DeleteMessage")
		return DeleteMessageModal(h, { key, props: { messageId: shown.messageId }, onEmit })
	if (shown.modal === "SetStatus") return SetStatusModal(h, { key, props: { session, nowMs }, onEmit })
	if (shown.modal === "Feedback") return FeedbackModal(h, { key, props: {}, onEmit })
	const unhandled: never = shown.modal
	return unhandled
}
