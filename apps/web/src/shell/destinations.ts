/** Which of the app's pages (`shared-screens/src/app/destinations.ts`) this build of the web app has. */
import { type DestinationId, type HostHas, isDestinationOn } from "@hazel/shared-screens/app/destinations"
import { hasUpdater, isDesktop } from "../platform/desktop"

export const hostHas: HostHas = { keyboard: true, desktopApp: isDesktop || hasUpdater }

/** Whether the page exists in this build. */
export const isAvailable = (id: DestinationId): boolean => isDestinationOn(id, hostHas)
