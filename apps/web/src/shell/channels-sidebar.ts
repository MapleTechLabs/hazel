import type { OrganizationId, UserId } from "@hazel/schema"
import { emptyData, Message, type Model } from "./channels-sidebar/model"

/**
 * The organization's channel data the root reads (`channels-sidebar/model.ts`): the list itself is
 * the shell's (`shared-screens/src/channel-sidebar/`, docked by `root/sections.ts`).
 */

export { Message, Model } from "./channels-sidebar/model"

export const init = (): Model => ({ organizationId: null, currentUserId: null, ...emptyData })

export const update = (model: Model, message: Message): Model =>
	Message.match(message, {
		UpdatedMembership: ({ membership }): Model => ({ ...model, membership }),
		UpdatedSections: ({ sections }): Model => ({
			...model,
			sections,
			loaded: { ...model.loaded, sections: true },
		}),
		UpdatedSectionChannels: ({ sectionKey, channels }): Model => ({
			...model,
			sectionChannels: { ...model.sectionChannels, [sectionKey]: channels },
		}),
		UpdatedFavorites: ({ channels }): Model => ({
			...model,
			favorites: channels,
			loaded: { ...model.loaded, favorites: true },
		}),
		UpdatedChannelCustomers: ({ customers }): Model => ({
			...model,
			channelCustomers: customers,
			loaded: { ...model.loaded, channelCustomers: true },
		}),
		UpdatedDmChannelIds: ({ channelIds }): Model => ({
			...model,
			dmChannelIds: channelIds,
			loaded: { ...model.loaded, dmChannelIds: true },
		}),
		UpdatedDmChannel: ({ channelId, channel }): Model => ({
			...model,
			dmChannels: { ...model.dmChannels, [channelId]: channel },
		}),
		UpdatedUnreadCounts: ({ counts }): Model => ({ ...model, unreadCounts: counts }),
		UpdatedUnreadChannels: ({ channels }): Model => ({ ...model, unreadChannels: channels }),
		UpdatedConnectMounts: ({ mounts }): Model => ({ ...model, connectMounts: mounts }),
		UpdatedOrganizations: ({ organizations }): Model => ({ ...model, organizations }),
		UpdatedSyncedChannels: ({ synced }): Model => ({ ...model, syncedChannels: synced }),
	})

/** The data belongs to one organization and user; another pair starts it empty. */
export const setContext = (
	model: Model,
	context: { readonly organizationId: OrganizationId | null; readonly currentUserId: UserId | null },
): Model =>
	model.organizationId === context.organizationId && model.currentUserId === context.currentUserId
		? model
		: { ...model, ...emptyData, ...context }

export { subscriptions } from "./channels-sidebar/subscriptions"
