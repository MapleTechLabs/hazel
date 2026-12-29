/** What names a failed send: the binding's error code (`E_…`), else the error's name. */
export const mailErrorCode = (error: unknown): string => {
	const { code, name } = (error ?? {}) as { readonly code?: unknown; readonly name?: unknown }
	return typeof code === "string" ? code : typeof name === "string" ? name : "unknown error"
}
