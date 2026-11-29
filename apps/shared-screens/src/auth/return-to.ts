/** Where a sign-in may send the visitor back to: same-origin paths only (`/x`, never `//host` or an absolute URL). */
export const safeReturnTo = (value: string | null | undefined): string | null => {
	if (value == null || !value.startsWith("/")) return null
	try {
		const url = new URL(value, "https://hazel.invalid")
		return url.origin === "https://hazel.invalid" ? `${url.pathname}${url.search}${url.hash}` : null
	} catch {
		return null
	}
}
