// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The shell's children with their Layers: the app's one ClientData, the RPC client, navigation on
 * the shell's Router, and the shell's own requests (the bus).
 */
import { Component, Router } from "@effect/ui"
import { ClientData, HazelRpc } from "@hazel/client-data"
import { AssistantPanel } from "@hazel/shared-screens/assistant/AssistantPanel"
import {
	HostedChannelSidebar,
	hostedSidebarLayer,
	SidebarHost,
} from "@hazel/shared-screens/channel-sidebar/hosted"
import { DmsHost, HostedDms } from "@hazel/shared-screens/dms/hosted"
import { navigatorWeb } from "./navigator"
import { CustomersSidebar, customersSidebarLayer } from "@hazel/shared-screens/customers/CustomersSidebar"
import { ChatSidebarSheet } from "@hazel/shared-screens/shell/ChatSidebarSheet"
import { ChannelSettingsHeader } from "@hazel/shared-screens/shell/ChannelSettingsHeader"
import { AccountMenu, OrgSwitcher, SwitchOrganization } from "@hazel/shared-screens/shell/Chrome"
import { MarkAllNotificationsRead, SectionSidebar } from "@hazel/shared-screens/shell/SectionSidebar"
import { AppRequest } from "@hazel/shared-screens/app/requests"
import { Effect, Layer } from "effect"
import { clientData } from "~/db/client"
import { type AppRoute, organizationRoute } from "../route"
import { publish } from "./bus"
import { persistDismissedHint } from "./hints"
import { VoiceCall, voiceCallLayer } from "../voice/VoiceCall"

/** A push of `route` on the shell's Router, from a screen's host callback. */
const pushOn = (router: Router.Router) => (route: AppRoute) => {
	Effect.runFork(router.push(route))
}

const withRouter = <A, E, R>(build: (push: (route: AppRoute) => void) => Layer.Layer<A, E, R>) =>
	Layer.unwrap(Effect.map(Effect.service(Router.Router), (router) => build(pushOn(router))))

/** The web's own side of the sidebar and DMs: the hint's storage, and compose's dialog. */
const featureHostsWeb = Layer.mergeAll(
	Layer.succeed(SidebarHost, { dismissHint: persistDismissedHint("create-channel") }),
	Layer.succeed(DmsHost, {
		compose: Effect.sync(() =>
			publish({ _tag: "AppRequest", request: AppRequest.OpenModal({ modal: { _tag: "CreateDm" } }) }),
		),
	}),
)

/** What the hosted chat screens (`app/hosted`) take from the web: its data, Router and host. */
const hostedWebLayer = Layer.mergeAll(navigatorWeb, featureHostsWeb, Layer.succeed(ClientData, clientData))

export const ShellChannelSidebar = Component.provide(HostedChannelSidebar, hostedWebLayer)

/** The AI panel on the app's data; its RPCs, `Navigate` and `Hazel.Host` come from the shell. */
export const ShellAssistantPanel = Component.provide(AssistantPanel, Layer.succeed(ClientData, clientData))

export const ShellDms = Component.provide(HostedDms, hostedWebLayer)

/** Another organization from the switcher: its home (a phone's chat list), or its setup. */
const switchLayer = (isMobile: boolean) =>
	withRouter((push) =>
		SwitchOrganization.layerWith((id, slug) => push(organizationRoute({ id, slug }, { isMobile }))),
	)

/** The data the chrome reads, the switcher's routes, and Activity's "Mark all as read" on the host. */
const chromeLayer = (isMobile: boolean) =>
	Layer.mergeAll(
		Layer.succeed(ClientData, clientData),
		switchLayer(isMobile),
		MarkAllNotificationsRead.layerWith(() => publish({ _tag: "MarkAllRead" })),
	)

/** A phone's chat sidebar sheet: the channel list with the switcher and the account card. */
export const ShellChatSidebarSheet = Component.provide(ChatSidebarSheet, (props) =>
	Layer.mergeAll(
		hostedSidebarLayer(props.sidebar.orgSlug).pipe(Layer.provide(hostedWebLayer)),
		chromeLayer(props.switcher.compact),
	),
)

/** The customers sidebar: its layout save on the app's data; its account card's chrome. */
export const ShellCustomersSidebar = Component.provide(CustomersSidebar, () =>
	Layer.mergeAll(
		Layer.unwrap(Effect.map(Effect.service(HazelRpc), (rpc) => customersSidebarLayer(clientData, rpc))),
		chromeLayer(false),
	),
)

export const ShellSectionSidebar = Component.provide(SectionSidebar, (props) =>
	chromeLayer(props.switcher.compact),
)
export const ShellOrgSwitcher = Component.provide(OrgSwitcher, (props) => chromeLayer(props.compact))
export const ShellAccountMenu = Component.provide(AccountMenu, chromeLayer(false))
export const ShellChannelSettingsHeader = Component.provide(
	ChannelSettingsHeader,
	Layer.succeed(ClientData, clientData),
)

/** The voice call's bar (`voice/VoiceCall.ts`), on the app's RPC client. */
export const ShellVoiceCall = Component.provide(VoiceCall, voiceCallLayer)
