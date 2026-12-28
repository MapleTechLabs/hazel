/** The callback's own pages: what to do when a connection cannot be finished in this browser. */
import { HttpServerResponse } from "effect/http"

const page = (status: number, title: string, text: string) =>
	HttpServerResponse.text(
		`<!doctype html><html lang="en"><head><meta charset="utf-8">` +
			`<meta name="viewport" content="width=device-width"><title>${title}</title></head>` +
			`<body><h1>${title}</h1><p>${text}</p></body></html>`,
		{
			status,
			contentType: "text/html; charset=utf-8",
			headers: {
				"cache-control": "no-store",
				"referrer-policy": "no-referrer",
				"x-content-type-options": "nosniff",
				"content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
			},
		},
	)

/** The browser is signed out, or signed in as someone else. */
export const signInToConnectPage = (frontendUrl: string) =>
	page(
		403,
		"Finish in your browser",
		"This connection has to be finished in a browser where you are signed in to Hazel. " +
			// A parsed URL's origin holds no character HTML reads as markup.
			`Open ${new URL(frontendUrl).origin} in your browser, sign in, and connect the integration again from Settings.`,
	)

/** The callback carries no state it can read. */
export const invalidConnectLinkPage = page(
	400,
	"Start again",
	"This connection link is invalid or has expired. Start again from Settings in Hazel.",
)
