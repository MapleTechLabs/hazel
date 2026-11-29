import { currentServer } from "~/config/server"

/** The install's link-preview worker (`VITE_LINK_PREVIEW_URL`, set by the stack; Hazel's own when unset). */
export const LINK_PREVIEW_URL = (currentServer().linkPreview ?? "https://link-preview.hazel.sh").replace(
	/\/+$/,
	"",
)
