/** Newsletter emails that the owner starts by hand. */
import * as Convex from "@alchemy.run/convex/Server";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { sendEmail } from "./email.ts";

const here = { main: import.meta.url };

class SendWelcomeEmail extends Convex.Action<SendWelcomeEmail>()(
  "emails:sendWelcomeEmail",
  {
    args: Schema.Struct({
      email: Schema.String,
      confirmationToken: Schema.String,
      unsubscribeToken: Schema.String,
    }),
    returns: Schema.Null,
    internal: true,
  },
) {}

const SendWelcomeEmailLive = Layer.succeed(
  SendWelcomeEmail,
  Effect.fn(function* (args) {
    const frontendUrl = yield* Config.String("FRONTEND_URL");
    const confirmationUrl = `${frontendUrl}/confirm?token=${args.confirmationToken}`;
    const unsubscribeUrl = `${frontendUrl}/unsubscribe?token=${args.unsubscribeToken}`;
    yield* sendEmail({
      to: args.email,
      subject: "Welcome to ChessMerge Updates!",
      text: `Welcome to ChessMerge!\n\nConfirm your email: ${confirmationUrl}\n\nUnsubscribe: ${unsubscribeUrl}`,
      html: `
        <h2>Welcome to ChessMerge!</h2>
        <p>Thank you for subscribing to our updates. You'll be the first to know about new features and game updates.</p>
        <p><a href="${confirmationUrl}">Confirm your email</a></p>
        <hr>
        <p style="font-size: 12px; color: #666;">
          <a href="${unsubscribeUrl}">Unsubscribe</a>
        </p>
      `,
    });
    return null;
  }, Effect.orDie),
);

class SendNewsletterEmail extends Convex.Action<SendNewsletterEmail>()(
  "emails:sendNewsletterEmail",
  {
    args: Schema.Struct({
      emails: Schema.Array(Schema.String),
      subject: Schema.String,
      content: Schema.String,
    }),
    returns: Schema.Null,
    internal: true,
  },
) {}

const BATCH_SIZE = 10;

const SendNewsletterEmailLive = Layer.succeed(
  SendNewsletterEmail,
  Effect.fn(function* ({ emails, subject, content }) {
    // Batches with a pause between them stay under the rate limit.
    for (let start = 0; start < emails.length; start += BATCH_SIZE) {
      if (start > 0) yield* Effect.sleep("1 second");
      yield* Effect.forEach(
        emails.slice(start, start + BATCH_SIZE),
        (to) => sendEmail({ to, subject, html: content }),
        { concurrency: "unbounded", discard: true },
      );
    }
    return null;
  }, Effect.orDie),
);

export const sendWelcomeEmail = Convex.serve(
  SendWelcomeEmail,
  here,
  SendWelcomeEmailLive,
);
export const sendNewsletterEmail = Convex.serve(
  SendNewsletterEmail,
  here,
  SendNewsletterEmailLive,
);

export const emailFunctions = [sendWelcomeEmail, sendNewsletterEmail] as const;
