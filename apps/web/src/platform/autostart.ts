/**
 * @module Desktop autostart functionality
 * @platform desktop
 * @description Enable/disable automatic app launch at system login
 */

import { getTauriAutostart } from "./tauri"

export async function enableAutostart(): Promise<boolean> {
	const autostart = getTauriAutostart()
	if (!autostart) throw new Error("Autostart unavailable")
	await autostart.enable()
	if (!(await autostart.isEnabled())) throw new Error("Autostart remained disabled")
	return true
}

export async function disableAutostart(): Promise<boolean> {
	const autostart = getTauriAutostart()
	if (!autostart) throw new Error("Autostart unavailable")
	await autostart.disable()
	if (await autostart.isEnabled()) throw new Error("Autostart remained enabled")
	return true
}

export async function isAutostartEnabled(): Promise<boolean> {
	const autostart = getTauriAutostart()
	if (!autostart) throw new Error("Autostart unavailable")
	return await autostart.isEnabled()
}
