/**
 * Typed 8-digit codes for the two emailed flows, sign-up and password reset.
 *
 * Convex Auth 2.1 completes them only with a link that holds a long code. Here
 * that link never reaches the player: `SendAuthEmail` keeps its code in
 * `authEmailCodes` and emails a short one, and authFlows.ts trades the short
 * code for the long one. Convex Auth still requires the secret of the browser
 * that started the flow, so a code alone opens nothing.
 *
 * Replace this with the short codes of Convex Auth once they are released:
 * https://github.com/convex/convex-auth/pull/980
 */
import * as Convex from "@alchemy.run/convex/Server";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { OWNER_EMAIL, sendEmail } from "./email.ts";
import { AuthEmailCodes, Users } from "./tables.ts";

const here = { main: import.meta.url };

const CODE_LENGTH = 8;
const CODE_ATTEMPTS = 5;

const Purpose = Schema.Literals(["signUp", "recovery"]);
type Purpose = typeof Purpose.Type;

/** The path tells `SendAuthEmail` the flow. Nobody opens these links. */
export const AUTH_EMAIL_LINKS = {
  signUp: "https://chessmerge.com/signUp",
  recovery: "https://chessmerge.com/recovery",
  // Required by Convex Auth. ChessMerge does not export the flow.
  changeEmail: "https://chessmerge.com/changeEmail",
};

const EMAILS: Record<
  Purpose,
  { subject: string; message: string; minutes: number }
> = {
  signUp: {
    subject: "Verify your ChessMerge email",
    message: "Enter this code in ChessMerge to verify your email address:",
    minutes: 15,
  },
  recovery: {
    subject: "Reset your ChessMerge password",
    message: "Enter this code in ChessMerge to choose a new password:",
    // Convex Auth ends a password reset after 10 minutes.
    minutes: 10,
  },
};

const emailKey = (email: string) => email.trim().toLowerCase().normalize("NFC");

/** A uniform random code: 10 ** 8 divides the kept range evenly. */
const createCode = Effect.sync(() => {
  const range = 10 ** CODE_LENGTH;
  const limit = Math.floor(2 ** 32 / range) * range;
  const random = new Uint32Array(1);
  do crypto.getRandomValues(random);
  while (random[0] >= limit);
  return String(random[0] % range).padStart(CODE_LENGTH, "0");
});

/** Deletes the codes of an address, for one flow or for both. */
export const deleteCodes = Effect.fn(function* (
  email: string,
  purpose?: Purpose,
) {
  const rows = yield* AuthEmailCodes.query((q) =>
    q.withIndex("email_and_purpose", (r) => {
      const byEmail = r.eq("email", emailKey(email));
      return purpose === undefined ? byEmail : byEmail.eq("purpose", purpose);
    }),
  ).collect;
  yield* Effect.forEach(rows, (row) => AuthEmailCodes.delete(row._id));
});

/**
 * The long code behind a short one. None when the code is wrong or expired.
 * A right code stays usable until it expires, so that a refused new password
 * does not need another email. Convex Auth accepts the long code only once.
 */
export const redeemCode = Effect.fn(function* (
  email: string,
  purpose: Purpose,
  code: string,
) {
  const row = Option.getOrUndefined(
    yield* AuthEmailCodes.query((q) =>
      q.withIndex("email_and_purpose", (r) =>
        r.eq("email", emailKey(email)).eq("purpose", purpose),
      ),
    ).unique,
  );
  const now = yield* Clock.currentTimeMillis;
  if (!row || row.attemptsLeft === 0 || row.expiresAt <= now) {
    return Option.none<string>();
  }
  if (row.code !== code) {
    yield* AuthEmailCodes.patch(row._id, {
      attemptsLeft: row.attemptsLeft - 1,
    });
    return Option.none<string>();
  }
  return Option.some(row.linkCode);
});

class DeleteExpiredCode extends Convex.Mutation<DeleteExpiredCode>()(
  "authEmails:deleteExpiredCode",
  {
    args: Schema.Struct({ id: AuthEmailCodes.Id }),
    returns: Schema.Null,
    internal: true,
  },
) {}

const DeleteExpiredCodeLive = Layer.succeed(
  DeleteExpiredCode,
  Effect.fn(function* ({ id }) {
    const row = yield* AuthEmailCodes.get(id);
    if (Option.isSome(row)) yield* AuthEmailCodes.delete(id);
    return null;
  }),
);

class DeliverCode extends Convex.Action<DeliverCode>()(
  "authEmails:deliverCode",
  {
    args: Schema.Struct({
      email: Schema.String,
      purpose: Purpose,
      code: Schema.String,
    }),
    returns: Schema.Null,
    internal: true,
  },
) {}

const DeliverCodeLive = Layer.succeed(
  DeliverCode,
  Effect.fn(function* ({ email, purpose, code }) {
    const { subject, message, minutes } = EMAILS[purpose];
    yield* sendEmail({
      to: email,
      subject,
      text: `${message}\n\n${code}\n\nThis code expires in ${minutes} minutes. If you did not request it, you can ignore this email.`,
      html: `
          <div style="font-family: Arial, sans-serif; color: #111827; line-height: 1.6;">
            <h1 style="font-size: 24px; margin: 0 0 16px;">ChessMerge</h1>
            <p>${message}</p>
            <p style="font-size: 32px; font-weight: 700; letter-spacing: 8px; margin: 24px 0;">${code}</p>
            <p>This code expires in ${minutes} minutes.</p>
            <p style="color: #6b7280; font-size: 14px;">If you did not request it, you can ignore this email.</p>
          </div>
        `,
    });
    return null;
  }, Effect.orDie),
);

class DeliverNotice extends Convex.Action<DeliverNotice>()(
  "authEmails:deliverNotice",
  {
    args: Schema.Struct({
      email: Schema.String,
      subject: Schema.String,
      text: Schema.String,
    }),
    returns: Schema.Null,
    internal: true,
  },
) {}

const DeliverNoticeLive = Layer.succeed(
  DeliverNotice,
  Effect.fn(function* ({ email, subject, text }) {
    yield* sendEmail({ to: email, subject, text });
    return null;
  }, Effect.orDie),
);

/** Takes the arguments that Convex Auth gives to Resend's `sendEmail`. */
export class SendAuthEmail extends Convex.Mutation<SendAuthEmail>()(
  "authEmails:sendAuthEmail",
  {
    args: Schema.Struct({
      options: Schema.Struct({
        apiKey: Schema.String,
        initialBackoffMs: Schema.Number,
        retryAttempts: Schema.Number,
        testMode: Schema.Boolean,
      }),
      from: Schema.String,
      to: Schema.Array(Schema.String),
      subject: Schema.String,
      text: Schema.String,
    }),
    returns: Schema.String,
    internal: true,
  },
) {}

const SendAuthEmailLive = Layer.succeed(
  SendAuthEmail,
  Effect.fn(function* ({ to: [email], subject, text }) {
    const link = text.match(/https:\/\/\S+/)?.[0];
    if (link === undefined) {
      // A notice, such as "Your password was changed".
      return yield* Convex.schedule(DeliverNotice, { email, subject, text });
    }

    const url = new URL(link);
    const linkCode = url.searchParams.get("code");
    const purpose = url.pathname.slice(1);
    if (linkCode === null || !Schema.is(Purpose)(purpose)) {
      return yield* Effect.die(new Error("Unexpected Convex Auth email"));
    }

    const lifetimeMs = EMAILS[purpose].minutes * 60_000;
    const code = yield* createCode;
    yield* deleteCodes(email, purpose);
    const id = yield* AuthEmailCodes.insert({
      email: emailKey(email),
      purpose,
      code,
      linkCode,
      attemptsLeft: CODE_ATTEMPTS,
      expiresAt: (yield* Clock.currentTimeMillis) + lifetimeMs,
    });
    yield* Convex.schedule(DeleteExpiredCode, { id }, { after: lifetimeMs });
    return yield* Convex.schedule(DeliverCode, { email, purpose, code });
  }),
);

export class SendAccountCreationEmail extends Convex.Action<SendAccountCreationEmail>()(
  "authEmails:sendAccountCreationEmail",
  {
    args: Schema.Struct({ email: Schema.String, userId: Users.Id }),
    returns: Schema.Null,
    internal: true,
  },
) {}

const SendAccountCreationEmailLive = Layer.succeed(
  SendAccountCreationEmail,
  Effect.fn(function* ({ email, userId }) {
    yield* sendEmail({
      to: OWNER_EMAIL,
      subject: "New account created on ChessMerge",
      text: `New account created: ${email}\nUser ID: ${userId}`,
    });
    return null;
  }, Effect.orDie),
);

export const sendAuthEmail = Convex.serve(
  SendAuthEmail,
  SendAuthEmailLive,
  here,
);
export const deleteExpiredCode = Convex.serve(
  DeleteExpiredCode,
  DeleteExpiredCodeLive,
  here,
);
export const deliverCode = Convex.serve(DeliverCode, DeliverCodeLive, here);
export const deliverNotice = Convex.serve(
  DeliverNotice,
  DeliverNoticeLive,
  here,
);
export const sendAccountCreationEmail = Convex.serve(
  SendAccountCreationEmail,
  SendAccountCreationEmailLive,
  here,
);

export const authEmailFunctions = [
  sendAuthEmail,
  deleteExpiredCode,
  deliverCode,
  deliverNotice,
  sendAccountCreationEmail,
] as const;
