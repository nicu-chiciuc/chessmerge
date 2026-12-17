import * as Config from "effect/Config";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";

/** Where the messages about new players and subscribers go. */
export const OWNER_EMAIL = "nicuchiciuc@gmail.com";

const FROM = { address: "notifications@chessmerge.com", name: "ChessMerge" };

const SendResult = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      success: Schema.Literal(true),
      result: Schema.Struct({
        permanent_bounces: Schema.Array(Schema.String),
      }),
    }),
    Schema.Struct({
      success: Schema.Literal(false),
      errors: Schema.Array(
        Schema.Struct({
          code: Schema.Union([Schema.Number, Schema.String]),
          message: Schema.String,
        }),
      ),
    }),
  ]),
);

export class EmailNotSent extends Data.TaggedError("EmailNotSent")<{
  readonly message: string;
}> {}

type Email = { to: string; subject: string } & (
  | { text: string; html?: string }
  | { text?: string; html: string }
);

const setting = (name: string) =>
  Config.String(name).pipe(
    Config.withDefault(""),
    Config.map((value) => value.trim()),
  );

/** Sends through Cloudflare. Once: a lost answer can hide an email that went out. */
export const sendEmail = Effect.fn(function* (email: Email) {
  const accountId = yield* setting("CLOUDFLARE_EMAIL_ACCOUNT_ID");
  const token = yield* setting("CLOUDFLARE_EMAIL_API_TOKEN");
  if (!accountId || !token) {
    return yield* new EmailNotSent({
      message:
        "CLOUDFLARE_EMAIL_ACCOUNT_ID and CLOUDFLARE_EMAIL_API_TOKEN are required for email sending.",
    });
  }
  const refused = (reason: string) =>
    new EmailNotSent({ message: `Cloudflare Email Sending ${reason}` });

  const response = yield* HttpClientRequest.post(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/email/sending/send`,
  ).pipe(
    HttpClientRequest.bearerToken(token),
    HttpClientRequest.bodyJson({ ...email, from: FROM }),
    Effect.flatMap(HttpClient.execute),
  );
  const { status } = response;
  const answer = yield* response.text.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(SendResult)),
    Effect.mapError(() => refused(`returned an invalid response (${status}).`)),
  );
  if (!answer.success) {
    const details = answer.errors.map(
      ({ code, message }) => `${code}: ${message}`,
    );
    return yield* refused(`failed (${status}): ${details.join("; ")}`);
  }
  if (status < 200 || status > 299)
    return yield* refused(`failed (${status}).`);
  const bounces = answer.result.permanent_bounces.length;
  if (bounces > 0) {
    return yield* refused(`permanently bounced for ${bounces} recipient(s).`);
  }
}, Effect.provide(FetchHttpClient.layer));
