import { Component } from "@effect/ui"
import { Locator, Scene } from "@effect/ui/testing"
import { describe, expect, test } from "vitest"
import { RefreshCurrentUser, ShowToast } from "../../../app/requests"
import { errorToast, successToast } from "../../../modals/feedback"
import { ada, button, field, session, subscriptionKey } from "../../../modals/test-support"
import type { PickedImage } from "../../../settings/shared/upload"
import type { CropSource } from "../../platform"
import { calculateInitialCrop, dragTo } from "./crop"
import {
	CropAvatar,
	OpenCrop,
	PickAvatar,
	ProfileMessage as M,
	ProfilePageNoDeps,
	ReadBrowserTimezone,
	ReleaseCrop,
	SaveProfile,
	UploadAvatar,
} from "./ProfilePage"

/** Profile: name and time zone saved in one update; a picked picture is cropped, then uploaded. */

const start = () =>
	Scene.start(ProfilePageNoDeps, { session })
		.expectExact(ReadBrowserTimezone.make({}))
		.resolve(ReadBrowserTimezone, M.DetectedBrowserTimezone({ timezone: "Europe/London" }))
const picked: PickedImage = { id: "image-1", name: "me.png", type: "image/png", size: 1000 }
const cropped: PickedImage = { id: "image-2", name: "avatar.webp", type: "image/webp", size: 500 }
const source: CropSource = { src: "blob:me", width: 800, height: 600 }
const imageCrop: Locator.Locator = Locator.make("<ts:ext ImageCrop>", (root) =>
	Locator.all(root, Locator.tag("ts:ext")),
)
const inDialog = (node: Locator.Node, root: Locator.Node) =>
	Locator.all(root, Locator.tag("ts:dialog")).some((dialog) => button("Save").all(dialog).includes(node))
/** The form's Save and the crop dialog's (a closed dialog is still in the tree). */
const formSave: Locator.Locator = Locator.make("<ts:button Save> outside the dialog", (root) =>
	button("Save")
		.all(root)
		.filter((node) => !inDialog(node, root)),
)
const cropSave: Locator.Locator = Locator.make("<ts:dialog> <ts:button Save>", (root) =>
	button("Save")
		.all(root)
		.filter((node) => inDialog(node, root)),
)

describe("profile page", () => {
	test("the form falls back to the browser's time zone, and the stored one replaces it", () => {
		const s = start()
		expect(s.get(field("First name")).props?.["value"]).toMatchObject({ text: "Ada" })
		s.subscription(
			subscriptionKey("storedTimezone", ada.id),
			M.UpdatedStoredTimezone({ timezone: "Asia/Tokyo" }),
		)
			.fire(formSave, "press")
			.expectNone()
			.fire(field("Last name"), "change", { value: "Byron", rev: 1, edit: 1 })
			.fire(formSave, "press")
			.expectExact(
				SaveProfile.make({
					userId: ada.id,
					values: { firstName: "Ada", lastName: "Byron", timezone: "Asia/Tokyo" },
				}),
			)
			.resolve(
				SaveProfile,
				M.SucceededSave({ values: { firstName: "Ada", lastName: "Byron", timezone: "Asia/Tokyo" } }),
			)
			// The session's user is read again (the sidebar, the phone's account), with the toast.
			.expectExact(RefreshCurrentUser.make({ toast: successToast("Profile updated successfully") }))
			.resolve(RefreshCurrentUser, Component.noop)
	})

	test("an emptied name shows its error and does not save", () => {
		const s = start()
			.fire(field("First name"), "change", { value: "", rev: 1, edit: 1 })
			.fire(formSave, "press")
			.expectNone()
		expect(s.get(field("First name")).props?.["error"]).toBe("First name is required")
	})

	test("a picked picture is cropped, uploaded, and the user read again", () => {
		start()
			.fire(button("Change picture"), "press")
			.expectExact(PickAvatar.make({}))
			.resolve(PickAvatar, M.PickedAvatar({ image: picked }))
			.expectExact(OpenCrop.make({ loadId: 1, image: picked }))
			.resolve(OpenCrop, M.OpenedCrop({ loadId: 1, source }))
			.expect(imageCrop)
			.toExist()
			.fire(cropSave, "press")
			.expectExact(CropAvatar.make({ image: picked, source, crop: calculateInitialCrop(800, 600) }))
			.resolve(CropAvatar, M.CroppedAvatar({ image: cropped }))
			.expectExact(
				ReleaseCrop.make({ image: picked, source }),
				UploadAvatar.make({ userId: ada.id, image: cropped }),
			)
			.resolve(ReleaseCrop, M.ReleasedCrop())
			.resolve(UploadAvatar, M.SucceededUploadAvatar())
			.expectExact(RefreshCurrentUser.make({ toast: successToast("Profile picture updated") }))
			.resolve(RefreshCurrentUser, Component.noop)
	})

	test("a file of the wrong type is refused before the crop", () => {
		start()
			.fire(button("Change picture"), "press")
			.resolve(PickAvatar, M.PickedAvatar({ image: { ...picked, type: "image/gif" } }))
			.expectExact(
				ShowToast.make({
					toast: errorToast({
						title: "Invalid file type",
						description: "Please select a JPEG, PNG, or WebP image",
					}),
				}),
			)
			.resolve(ShowToast, Component.noop)
	})
})

describe("crop geometry", () => {
	test("a move stays inside the image; a corner resizes from the opposite one", () => {
		const image = { width: 800, height: 600 }
		const start = calculateInitialCrop(800, 600)
		expect(start).toEqual({ x: 100, y: 0, size: 600 })
		// 800 shown at 400: half scale.
		expect(dragTo(image, { mode: "move", startX: 0, startY: 0, startCrop: start }, 500, 500)).toEqual({
			x: 200,
			y: 0,
			size: 600,
		})
		expect(
			dragTo(image, { mode: "resize-se", startX: 0, startY: 0, startCrop: start }, -50, -50),
		).toEqual({
			x: 100,
			y: 0,
			size: 500,
		})
	})

	test("a picture under 50px keeps its square inside it", () => {
		const image = { width: 40, height: 30 }
		const start = calculateInitialCrop(image.width, image.height)
		expect(start).toEqual({ x: 5, y: 0, size: 30 })
		expect(dragTo(image, { mode: "move", startX: 0, startY: 0, startCrop: start }, 100, 0)).toEqual({
			x: 10,
			y: 0,
			size: 30,
		})
		for (const mode of ["resize-nw", "resize-ne", "resize-sw", "resize-se"] as const)
			for (const travel of [-20, 20])
				expect(
					dragTo(image, { mode, startX: 0, startY: 0, startCrop: start }, travel, travel).size,
				).toBe(30)
	})
})
