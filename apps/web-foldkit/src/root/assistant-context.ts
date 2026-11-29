import type { Assistant } from "@hazel/domain/models"
import { bounded } from "@hazel/shared-screens/app/page-context"
import { type AppRoute, hrefOf, orgSlugOf, titleOf } from "../route"

/**
 * What the member is looking at, sent with a message (`Assistant.Context`). A page that knows more
 * reports it (`shared-screens/src/app/page-context.ts`); any other org page gets its route's.
 */

const TITLE_SUFFIX = " · Hazel"

/** A route parameter's entity kind: `accountId` is a customer, the rest are named after the parameter. */
const ENTITY_KINDS = new Map([
	["accountId", "customer"],
	["channelId", "channel"],
	["ruleId", "signal_rule"],
])

const snakeCase = (name: string) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)

/** The route's id parameters (`channelId`, `accountId`, ...) as entities, without names. */
const routeEntities = (route: AppRoute): Array<Assistant.ContextEntity> =>
	Object.entries(route).flatMap(([key, value]) =>
		key.endsWith("Id") && typeof value === "string"
			? [{ kind: ENTITY_KINDS.get(key) ?? snakeCase(key.slice(0, -2)), id: value }]
			: [],
	)

/** Any org page: its section ("Settings", "Customers"), path, tag and the ids in its route. */
export const routeContextOf = (route: AppRoute): Assistant.Context | null =>
	orgSlugOf(route) === undefined
		? null
		: bounded({
				label: titleOf(route).replace(TITLE_SUFFIX, ""),
				path: hrefOf(route),
				route: route._tag,
				entities: routeEntities(route),
			})

/** Every element of the AI panel sits under this mark (`root/assistant.ts`). */
export const PANEL_MARK = "data-ai-panel"

/**
 * Whether a key event comes from inside the AI panel: page hotkeys leave those keys to it, so typing
 * in its composer never opens a page's picker or marks a channel read.
 */
export const isInAssistantPanel = (target: EventTarget | null): boolean =>
	typeof Element !== "undefined" && target instanceof Element && target.closest(`[${PANEL_MARK}]`) !== null
