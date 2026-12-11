/**
 * The call's sounds: two soft notes when you join or leave, one when someone else does. The host
 * plays them (`CallHost.playCue`; the web draws them with oscillators). They follow the app's sound
 * settings (off is off; the volume scales them).
 */
import { Schema } from "effect"

export const VoiceCue = Schema.Literals(["joined", "left", "peerJoined", "peerLeft"])
export type VoiceCue = typeof VoiceCue.Type
