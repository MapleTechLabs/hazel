import type { Tessera } from "@hazel/ui/vocabulary/index"
import { paletteDestinations } from "../app/destinations"
import type { PalettePage, ThemePreference } from "../app/requests"
import type { Session } from "../app/session"
import { CommandPalette } from "../palette/CommandPalette"
import type { PhoneShellModel } from "./PhoneShell"

/** Opens a fresh palette on `page`, over one that is open. */
export const openPalette = (model: PhoneShellModel, page: PalettePage): PhoneShellModel => ({
	...model,
	palette: { page, opened: (model.palette?.opened ?? 0) + 1, isOpen: true },
})

export const closePalette = (model: PhoneShellModel): PhoneShellModel =>
	model.palette === null ? model : { ...model, palette: { ...model.palette, isOpen: false } }

/** The command palette as the phone's sheet, each opening its own component; none outside a workspace. */
export const phonePalette = <Msg>(
	h: Tessera.H<Msg>,
	shown: NonNullable<PhoneShellModel["palette"]>,
	session: Session,
	theme: ThemePreference,
	nowMs: number,
	closed: Msg,
) => {
	const { user, organization, orgSlug } = session
	if (user === null || organization === null || orgSlug === null) return null
	return CommandPalette(h, {
		key: `palette:${shown.opened}`,
		props: {
			page: shown.page,
			open: shown.isOpen,
			organizationId: organization.id,
			userId: user.id,
			orgSlug,
			theme,
			destinations: paletteDestinations(orgSlug, { keyboard: false, desktopApp: false }),
			shortcuts: null,
			// Inviting is the Invitations page here, and the phone has no AI panel.
			offers: { invite: false, aiPanel: false },
			nowMs,
		},
		onEmit: {
			RequestedClose: () => closed,
			RequestedAiPanel: () => undefined,
			PickedStatus: () => undefined,
		},
	})
}
