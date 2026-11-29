// Effect UI is a public preview: every API is experimental by design here.
// @effect-diagnostics experimentalApiUsage:off
/**
 * The frame's own controls and full-page states, with the markup and classes today's kit drew
 * (`components/ui` buttons, links, the count badge, the loader, the app's error and not-found
 * screens), so the frame looks the same. Pages draw with the `hazel` vocabulary instead.
 */
import type { Html } from "@effect/ui/html"
import { twMerge } from "tailwind-merge"

type H<M> = Html.H<M>

// CLASSES

/** `buttonStyles({ intent: "plain", size: "sq-md" })`. */
export const BUTTON_PLAIN_SQ_MD =
	"[--btn-border:var(--color-fg)]/15 [--btn-icon-active:var(--btn-fg)] [--btn-radius:calc(var(--radius-lg)-1px)] bg-(--btn-bg) text-(--btn-fg) outline-(--btn-outline) ring-(--btn-ring) not-disabled:not-data-pending:hover:bg-(--btn-overlay) not-disabled:not-data-pending:active:bg-(--btn-overlay) relative isolate inline-flex items-center justify-center whitespace-nowrap border font-medium hover:no-underline transition-[background-color,border-color,color,box-shadow,scale] duration-150 ease-out not-disabled:not-data-pending:active:scale-[0.98] focus:outline-0 focus-visible:outline focus-visible:outline-offset-2 focus-visible:ring-2 focus-visible:ring-offset-3 focus-visible:ring-offset-bg *:data-[slot=icon]:-mx-0.5 *:data-[slot=icon]:shrink-0 *:data-[slot=icon]:self-center *:data-[slot=icon]:text-(--btn-icon) focus-visible:*:data-[slot=icon]:text-(--btn-icon-active)/80 not-disabled:not-data-pending:hover:*:data-[slot=icon]:text-(--btn-icon-active)/90 forced-colors:[--btn-icon:ButtonText] forced-colors:hover:[--btn-icon:ButtonText] *:data-[slot=loader]:-mx-0.5 *:data-[slot=loader]:shrink-0 *:data-[slot=loader]:self-center *:data-[slot=loader]:text-(--btn-icon) data-pending:opacity-50 data-disabled:opacity-50 data-disabled:forced-colors:text-[GrayText] *:data-[slot=color-swatch]:-mx-0.5 *:data-[slot=color-swatch]:shrink-0 *:data-[slot=color-swatch]:self-center *:data-[slot=color-swatch]:[--color-swatch-size:--spacing(5)] border-transparent [--btn-bg:transparent] [--btn-icon:var(--color-muted-fg)] [--btn-outline:var(--color-ring)] [--btn-overlay:var(--color-secondary)] [--btn-ring:var(--color-ring)]/20 touch-target size-11 sm:size-9 *:data-[slot=icon]:size-5 sm:*:data-[slot=icon]:size-4.5 *:data-[slot=loader]:size-5 sm:*:data-[slot=loader]:size-4.5 rounded-lg"

/** `buttonStyles({ intent: "plain", size: "sq-lg" })`. */
export const BUTTON_PLAIN_SQ_LG =
	"[--btn-border:var(--color-fg)]/15 [--btn-icon-active:var(--btn-fg)] [--btn-radius:calc(var(--radius-lg)-1px)] bg-(--btn-bg) text-(--btn-fg) outline-(--btn-outline) ring-(--btn-ring) not-disabled:not-data-pending:hover:bg-(--btn-overlay) not-disabled:not-data-pending:active:bg-(--btn-overlay) relative isolate inline-flex items-center justify-center whitespace-nowrap border font-medium hover:no-underline transition-[background-color,border-color,color,box-shadow,scale] duration-150 ease-out not-disabled:not-data-pending:active:scale-[0.98] focus:outline-0 focus-visible:outline focus-visible:outline-offset-2 focus-visible:ring-2 focus-visible:ring-offset-3 focus-visible:ring-offset-bg *:data-[slot=icon]:-mx-0.5 *:data-[slot=icon]:shrink-0 *:data-[slot=icon]:self-center *:data-[slot=icon]:text-(--btn-icon) focus-visible:*:data-[slot=icon]:text-(--btn-icon-active)/80 not-disabled:not-data-pending:hover:*:data-[slot=icon]:text-(--btn-icon-active)/90 forced-colors:[--btn-icon:ButtonText] forced-colors:hover:[--btn-icon:ButtonText] *:data-[slot=loader]:-mx-0.5 *:data-[slot=loader]:shrink-0 *:data-[slot=loader]:self-center *:data-[slot=loader]:text-(--btn-icon) data-pending:opacity-50 data-disabled:opacity-50 data-disabled:forced-colors:text-[GrayText] *:data-[slot=color-swatch]:-mx-0.5 *:data-[slot=color-swatch]:shrink-0 *:data-[slot=color-swatch]:self-center *:data-[slot=color-swatch]:[--color-swatch-size:--spacing(5)] border-transparent [--btn-bg:transparent] [--btn-icon:var(--color-muted-fg)] [--btn-outline:var(--color-ring)] [--btn-overlay:var(--color-secondary)] [--btn-ring:var(--color-ring)]/20 touch-target size-12 sm:size-10 *:data-[slot=icon]:size-6 sm:*:data-[slot=icon]:size-5 *:data-[slot=loader]:size-6 sm:*:data-[slot=loader]:size-5 rounded-lg"

/** `buttonStyles({ intent: "outline", size: "sm" })`. */
const BUTTON_OUTLINE_SM =
	"[--btn-border:var(--color-fg)]/15 [--btn-icon-active:var(--btn-fg)] [--btn-radius:calc(var(--radius-lg)-1px)] bg-(--btn-bg) text-(--btn-fg) outline-(--btn-outline) ring-(--btn-ring) not-disabled:not-data-pending:hover:bg-(--btn-overlay) not-disabled:not-data-pending:active:bg-(--btn-overlay) relative isolate inline-flex items-center justify-center whitespace-nowrap border font-medium hover:no-underline transition-[background-color,border-color,color,box-shadow,scale] duration-150 ease-out not-disabled:not-data-pending:active:scale-[0.98] focus:outline-0 focus-visible:outline focus-visible:outline-offset-2 focus-visible:ring-2 focus-visible:ring-offset-3 focus-visible:ring-offset-bg *:data-[slot=icon]:-mx-0.5 *:data-[slot=icon]:shrink-0 *:data-[slot=icon]:self-center *:data-[slot=icon]:text-(--btn-icon) focus-visible:*:data-[slot=icon]:text-(--btn-icon-active)/80 not-disabled:not-data-pending:hover:*:data-[slot=icon]:text-(--btn-icon-active)/90 forced-colors:[--btn-icon:ButtonText] forced-colors:hover:[--btn-icon:ButtonText] *:data-[slot=loader]:-mx-0.5 *:data-[slot=loader]:shrink-0 *:data-[slot=loader]:self-center *:data-[slot=loader]:text-(--btn-icon) data-pending:opacity-50 data-disabled:opacity-50 data-disabled:forced-colors:text-[GrayText] *:data-[slot=color-swatch]:-mx-0.5 *:data-[slot=color-swatch]:shrink-0 *:data-[slot=color-swatch]:self-center *:data-[slot=color-swatch]:[--color-swatch-size:--spacing(5)] border-border shadow-xs not-disabled:not-data-pending:hover:border-border-hover [--btn-bg:transparent] [--btn-icon:var(--color-muted-fg)] [--btn-outline:var(--color-ring)] [--btn-overlay:var(--color-secondary)] [--btn-ring:var(--color-ring)]/20 min-h-9 gap-x-1.5 px-3 py-[calc(--spacing(2)-1px)] sm:min-h-8 sm:px-[calc(--spacing(3)-1px)] sm:py-[calc(--spacing(1.5)-1px)] sm:text-sm/5 *:data-[slot=icon]:size-4.5 sm:*:data-[slot=icon]:size-4 *:data-[slot=loader]:size-4.5 sm:*:data-[slot=loader]:size-4 rounded-lg"

/** `buttonStyles({ intent: "primary" })`. */
const BUTTON_PRIMARY =
	"[--btn-outline:var(--btn-bg)] [--btn-radius:calc(var(--radius-lg)-1px)] [--btn-ring:var(--btn-bg)]/20 bg-(--btn-bg) text-(--btn-fg) outline-(--btn-outline) ring-(--btn-ring) not-disabled:not-data-pending:hover:bg-(--btn-overlay) not-disabled:not-data-pending:active:bg-(--btn-overlay) relative isolate inline-flex items-center justify-center whitespace-nowrap border border-(--btn-border) font-medium hover:no-underline transition-[background-color,border-color,color,box-shadow,scale] duration-150 ease-out not-disabled:not-data-pending:active:scale-[0.98] focus:outline-0 focus-visible:outline focus-visible:outline-offset-2 focus-visible:ring-2 focus-visible:ring-offset-3 focus-visible:ring-offset-bg *:data-[slot=icon]:-mx-0.5 *:data-[slot=icon]:shrink-0 *:data-[slot=icon]:self-center *:data-[slot=icon]:text-(--btn-icon) focus-visible:*:data-[slot=icon]:text-(--btn-icon-active)/80 not-disabled:not-data-pending:hover:*:data-[slot=icon]:text-(--btn-icon-active)/90 forced-colors:[--btn-icon:ButtonText] forced-colors:hover:[--btn-icon:ButtonText] *:data-[slot=loader]:-mx-0.5 *:data-[slot=loader]:shrink-0 *:data-[slot=loader]:self-center *:data-[slot=loader]:text-(--btn-icon) data-pending:opacity-50 data-disabled:opacity-50 data-disabled:forced-colors:text-[GrayText] *:data-[slot=color-swatch]:-mx-0.5 *:data-[slot=color-swatch]:shrink-0 *:data-[slot=color-swatch]:self-center *:data-[slot=color-swatch]:[--color-swatch-size:--spacing(5)] shadow-control [--btn-border:transparent] [--btn-bg:var(--color-primary)] [--btn-fg:var(--color-primary-fg)] [--btn-icon-active:var(--primary-fg)]/80 [--btn-icon:var(--primary-fg)]/60 [--btn-overlay:color-mix(in_oklab,var(--color-primary-fg)_10%,var(--color-primary)_90%)] min-h-10 gap-x-2 px-[calc(--spacing(3.5)-1px)] py-[calc(--spacing(2.5)-1px)] sm:min-h-9 sm:px-3 sm:py-[calc(--spacing(1.5)-1px)] sm:text-sm/6 *:data-[slot=icon]:size-5 sm:*:data-[slot=icon]:size-4 *:data-[slot=loader]:size-5 sm:*:data-[slot=loader]:size-4 rounded-lg"

/** `linkStyles({ hasHref: false })`. */
const LINK_NO_HREF =
	"font-medium outline-0 outline-offset-2 transition-[color,_opacity] focus-visible:outline-2 focus-visible:outline-ring forced-colors:outline-[Highlight] data-disabled:cursor-default data-disabled:text-muted-fg forced-colors:data-disabled:text-[GrayText]"

/** `linkStyles({ hasHref: true })`. */
const LINK_HREF =
	"font-medium outline-0 outline-offset-2 transition-[color,_opacity] focus-visible:outline-2 focus-visible:outline-ring forced-colors:outline-[Highlight] data-disabled:cursor-default data-disabled:text-muted-fg forced-colors:data-disabled:text-[GrayText] cursor-pointer"

/** `components/ui/link.tsx`'s class composition. */
export const linkClassName = (options: { readonly hasHref: boolean; readonly className?: string }) =>
	twMerge(options.hasHref ? LINK_HREF : LINK_NO_HREF, options.className)

// CONTROLS

/** A React Aria button of the kit: `base` is its intent and size, `className` places it. */
export const kitButton = <M>(
	h: H<M>,
	options: {
		readonly base: string
		readonly className?: string | undefined
		readonly attrs?: Readonly<Record<string, string | undefined>>
		readonly onPress: M
	},
	...children: ReadonlyArray<unknown>
) =>
	h.button
		.attrs({ "data-react-aria-pressable": "true", type: "button", tabindex: "0", ...options.attrs })
		.class(twMerge(options.base, options.className))
		.on("click", options.onPress)
		.children(...(children as Array<never>))

/** An unread count: a solid brand pill (`ui/count-badge.ts`); `className` places it. */
export const countBadge = <M>(
	h: H<M>,
	options: {
		readonly count: number
		readonly isCapped?: boolean
		readonly className?: string
		readonly attrs?: Readonly<Record<string, string>>
	},
) =>
	h.span
		.attrs(options.attrs ?? {})
		.class(
			twMerge(
				"flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 font-medium text-2xs text-primary-fg tabular-nums",
				options.className,
			),
		)
		.children(options.isCapped && options.count > 99 ? "99+" : String(options.count))

/** A section heading (`heading({ variant: "section" })`) at level 1. */
export const sectionHeading = <M>(h: H<M>, className: string, text: string) =>
	h.h1
		.class(
			twMerge(
				"[text-wrap-style:balance] text-fg font-semibold text-base/6 tracking-[-0.011em]",
				className,
			),
		)
		.children(text)

// FULL-PAGE STATES

/** `components/ui/empty-state`: a title, a line under it and an action. */
const emptyState = <M>(
	h: H<M>,
	options: { readonly title: string; readonly description: string | undefined; readonly action: unknown },
) =>
	h.div
		.class("flex flex-col items-center justify-center py-16 text-center")
		.children(
			h.h3.class("font-semibold text-fg").children(options.title),
			options.description === undefined
				? null
				: h.p.class("mt-1 max-w-sm text-muted-fg text-sm").children(options.description),
			h.div.class("mt-4").children(options.action as never),
		)

const dots = [
	"animate-bounce [animation-delay:0s]",
	"animate-bounce [animation-delay:0.2s]",
	"animate-bounce [animation-delay:0.4s]",
]

/**
 * `components/loader.tsx`: the full-page loader `_app` shows while auth or the user loads. With
 * `onReload`, loading has stalled: a note and a reload button show under it, and the loader keeps
 * waiting, so data that arrives late still replaces it.
 */
export const appLoader = <M>(h: H<M>, onReload?: M) =>
	h.div
		// The last screen's paint stays up while this shows (`app/paint.ts`).
		.attr("data-paint", "loader")
		.class("flex h-screen flex-col items-center justify-center gap-6")
		.children(
			h.div.class("flex w-full max-w-sm flex-col items-center gap-4").children(
				h.div
					.class(
						"mask-radial-at-center mask-radial-from-black mask-radial-to-transparent relative aspect-square w-full",
					)
					.children(
						h.img.attrs({
							src: "/images/squirrle_window.webp",
							alt: "squirrel",
							class: "mask-size-[110%_90%] mask-linear-to-r mask-from-black mask-to-transparent mask-center mask-no-repeat mask-[url(/images/image-mask.webp)] h-full w-full rounded-md bg-center bg-cover bg-no-repeat object-cover",
						}),
					),
				h.div
					.attrs({
						"aria-label": "Loading",
						"aria-valuemax": "100",
						"aria-valuemin": "0",
						"data-slot": "control",
						role: "progressbar",
					})
					.class(
						"w-full [&>[data-slot=progress-bar-header]+[data-slot=progress-bar-track]]:mt-2 [&>[data-slot=progress-bar-header]+[slot='description']]:mt-1 [&>[slot='description']+[data-slot=progress-bar-track]]:mt-2 [&>[data-slot=progress-bar-track]+[slot=description]]:mt-2 [&>[data-slot=progress-bar-track]+[slot=errorMessage]]:mt-2 *:data-[slot=progress-bar-header]:font-medium",
					)
					.children(
						h.span
							.attr("data-slot", "progress-bar-track")
							.class("relative block w-full")
							.children(
								h.div
									.class("flex w-full items-center gap-x-2")
									.children(
										h.div
											.class(
												"relative h-1.5 w-full overflow-hidden rounded-full bg-secondary outline-1 outline-transparent -outline-offset-1 will-change-transform",
											)
											.children(
												h.div
													.attr("data-slot", "progress-content")
													.class(
														"absolute top-0 left-0 h-full w-2/5 animate-progress-slide rounded-full bg-primary forced-colors:bg-[Highlight]",
													),
											),
									),
							),
					),
			),
			h.p
				.class("font-bold font-mono text-xl")
				.children(
					"Loading",
					h.span
						.class("inline-block")
						.children(...dots.map((dot) => h.span.class(dot).children("."))),
				),
			onReload === undefined
				? null
				: h.div
						.attr("role", "status")
						.class("flex flex-col items-center gap-3 text-center")
						.children(
							h.p
								.class("text-muted-fg text-sm")
								.children("This is taking longer than usual. Still trying…"),
							kitButton(h, { base: BUTTON_OUTLINE_SM, onPress: onReload }, "Reload"),
						),
		)

/**
 * A full-page error the app cannot get past on its own (the API did not answer, `user.me` failed):
 * what happened, and a way to try again.
 */
export const appError = <M>(
	h: H<M>,
	options: { readonly title: string; readonly description: string | undefined; readonly onRetry: M },
) =>
	h.div
		.attr("role", "alert")
		.class("flex h-screen items-center justify-center p-6")
		.children(
			emptyState(h, {
				title: options.title,
				description: options.description,
				action: kitButton(h, { base: BUTTON_PRIMARY, onPress: options.onRetry }, "Try again"),
			}),
		)

/** The route names an organization the user cannot see: it does not exist or they are not a member. */
export const organizationNotFound = <M>(h: H<M>, orgSlug: string) =>
	h.div.class("flex h-screen items-center justify-center p-6").children(
		emptyState(h, {
			title: "Workspace not found",
			description: `The workspace “${orgSlug}” does not exist, or you are not a member of it.`,
			action: h.a
				.attrs({
					href: "/",
					class: "[--btn-outline:var(--btn-bg)] [--btn-radius:calc(var(--radius-lg)-1px)] [--btn-ring:var(--btn-bg)]/20 bg-(--btn-bg) text-(--btn-fg) outline-(--btn-outline) ring-(--btn-ring) not-disabled:not-data-pending:hover:bg-(--btn-overlay) not-disabled:not-data-pending:active:bg-(--btn-overlay) relative isolate inline-flex items-center justify-center whitespace-nowrap border border-(--btn-border) font-medium hover:no-underline transition-[background-color,border-color,color,box-shadow,scale] duration-150 ease-out not-disabled:not-data-pending:active:scale-[0.98] focus:outline-0 focus-visible:outline focus-visible:outline-offset-2 focus-visible:ring-2 focus-visible:ring-offset-3 focus-visible:ring-offset-bg *:data-[slot=icon]:-mx-0.5 *:data-[slot=icon]:shrink-0 *:data-[slot=icon]:self-center *:data-[slot=icon]:text-(--btn-icon) focus-visible:*:data-[slot=icon]:text-(--btn-icon-active)/80 not-disabled:not-data-pending:hover:*:data-[slot=icon]:text-(--btn-icon-active)/90 forced-colors:[--btn-icon:ButtonText] forced-colors:hover:[--btn-icon:ButtonText] *:data-[slot=loader]:-mx-0.5 *:data-[slot=loader]:shrink-0 *:data-[slot=loader]:self-center *:data-[slot=loader]:text-(--btn-icon) data-pending:opacity-50 data-disabled:opacity-50 data-disabled:forced-colors:text-[GrayText] *:data-[slot=color-swatch]:-mx-0.5 *:data-[slot=color-swatch]:shrink-0 *:data-[slot=color-swatch]:self-center *:data-[slot=color-swatch]:[--color-swatch-size:--spacing(5)] shadow-control [--btn-border:transparent] [--btn-bg:var(--color-primary)] [--btn-fg:var(--color-primary-fg)] [--btn-icon-active:var(--primary-fg)]/80 [--btn-icon:var(--primary-fg)]/60 [--btn-overlay:color-mix(in_oklab,var(--color-primary-fg)_10%,var(--color-primary)_90%)] min-h-10 gap-x-2 px-[calc(--spacing(3.5)-1px)] py-[calc(--spacing(2.5)-1px)] sm:min-h-9 sm:px-3 sm:py-[calc(--spacing(1.5)-1px)] sm:text-sm/6 *:data-[slot=icon]:size-5 sm:*:data-[slot=icon]:size-4 *:data-[slot=loader]:size-5 sm:*:data-[slot=loader]:size-4 rounded-lg",
				})
				.children("Go to your workspace"),
		}),
	)
