/**
 * Re-exports `@hazel/shared-screens/customers/data/channels` at its old path, bound to the app's `clientData`, and keeps the
 * channel mark (a Foldkit view).
 */
import { type ChannelOption, makeChannelData } from "@hazel/shared-screens/customers/data/channels"
import type { Html, HtmlBuilder } from "foldkit/html"
import { clientData } from "~/db/client"
import { IconHashtag, IconLock } from "../icons"
import { discordLogo, slackLogo } from "../ui/brand-icons"

export * from "@hazel/shared-screens/customers/data/channels"

export const {
	channelOptionsStream,
	channelLinksStream,
	channelCustomerStream,
	optimisticLinkAction,
	linkChannelAction,
	unlinkChannelAction,
} = makeChannelData(clientData)

// VIEW
