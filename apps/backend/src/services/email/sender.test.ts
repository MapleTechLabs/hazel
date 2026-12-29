import { ConfigProvider, Effect, Layer } from "effect"
import { expect, it } from "vitest"
import { recordTelemetry } from "../../test/recorded-telemetry"
import { InviteMailer } from "../invite-mailer"
import { EmailSender } from "./sender"

const ADDRESS = "someone@example.com"
const refusal = (code?: string) =>
	Object.assign(new Error(`destination ${ADDRESS} is not verified`), code === undefined ? {} : { code })
const binding = (code?: string) => ({ send: () => Promise.reject(refusal(code)) })

const reply = (code?: string) =>
	Effect.flatMap(EmailSender, (sender) =>
		sender.send({
			from: { email: "support@hazel.test", name: "Hazel" },
			to: [ADDRESS],
			replyTo: "support@hazel.test",
			subject: "Hi",
			text: "Hi",
			html: "Hi",
			headers: {},
		}),
	).pipe(Effect.provide(EmailSender.layerBinding(binding(code))))

const invite = (code?: string) =>
	Effect.flatMap(InviteMailer, (mailer) =>
		mailer.send({
			to: ADDRESS,
			organizationName: "Hazel",
			inviterName: "Grace",
			acceptUrl: "https://app.hazel.test/invite/example",
		}),
	).pipe(
		Effect.provide(
			InviteMailer.layerBinding(binding(code)).pipe(
				Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
			),
		),
	)

it.each([
	["a reply", reply],
	["an invitation", invite],
] as const)("%s that was not sent says the provider's code", async (_, send) => {
	const telemetry = recordTelemetry()
	const failure = (code?: string) =>
		Effect.runPromise(
			Effect.flip(send(code) as Effect.Effect<unknown, { message: string }>).pipe(
				Effect.provide(telemetry.layer),
			),
		)
	expect((await failure("E_RECIPIENT_NOT_ALLOWED")).message).toBe(
		"The email was not sent (E_RECIPIENT_NOT_ALLOWED)",
	)
	expect((await failure()).message).toBe("The email was not sent (Error)")
	expect(telemetry.text()).not.toContain(ADDRESS)
})
