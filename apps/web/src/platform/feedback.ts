import { systemUi } from "./system-ui"

/**
 * Haptic feedback, where the shell has it (the iOS app). The app never asks for a buzz; a
 * component plays the one its kind of interaction means, so features get it by using the
 * component:
 *
 * - `selection`: a discrete value changed (Switch, Checkbox, Radio, Tabs, ChoiceBox).
 * - `impact`: something with weight arrived under the finger (a context menu opening as a sheet).
 * - `success` / `warning` / `error`: how something turned out (a Toast of that kind).
 *
 * Plain buttons, links, navigation and typing play nothing; the system's own menus (a long
 * press's, a Select's) play their own. A browser and the desktop shells play nothing either.
 */
export type Feedback = "selection" | "impact" | "success" | "warning" | "error"

/** Plays an outcome's feedback now: run it from a component's Command (a Toast of that kind). */
export const playFeedback = (kind: Feedback): void => systemUi()?.feedback(kind)
