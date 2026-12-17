/**
 * Typed 8-digit codes for the two emailed flows, sign-up and password reset.
 *
 * Convex Auth 2.1 completes them only with a link that holds a long code. Here
 * that link never reaches the player: `sendAuthEmail` keeps its code in
 * `authEmailCodes` and emails a short one, and authFlows.ts trades the short
 * code for the long one. Convex Auth still requires the secret of the browser
 * that started the flow, so a code alone opens nothing.
 *
 * Replace this with the short codes of Convex Auth once they are released:
 * https://github.com/convex/convex-auth/pull/980
 */
import { v, type Infer } from "convex/values";

import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  type MutationCtx,
} from "./_generated/server";
import { sendEmail } from "./email";

const CODE_LENGTH = 8;
const CODE_ATTEMPTS = 5;

const purposeValidator = v.union(v.literal("signUp"), v.literal("recovery"));
type Purpose = Infer<typeof purposeValidator>;

/** The path tells `sendAuthEmail` the flow. Nobody opens these links. */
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

/** Takes the arguments that Convex Auth gives to Resend's `sendEmail`. */
export const sendAuthEmail = internalMutation({
  args: {
    options: v.object({
      apiKey: v.string(),
      initialBackoffMs: v.number(),
      retryAttempts: v.number(),
      testMode: v.boolean(),
    }),
    from: v.string(),
    to: v.array(v.string()),
    subject: v.string(),
    text: v.string(),
  },
  returns: v.string(),
  handler: async (ctx, { to, subject, text }): Promise<string> => {
    const [email] = to;
    const link = text.match(/https:\/\/\S+/)?.[0];
    if (link === undefined) {
      // A notice, such as "Your password was changed".
      return await ctx.scheduler.runAfter(
        0,
        internal.authEmails.deliverNotice,
        { email, subject, text },
      );
    }

    const url = new URL(link);
    const linkCode = url.searchParams.get("code");
    const purpose = url.pathname.slice(1);
    if (linkCode === null || (purpose !== "signUp" && purpose !== "recovery")) {
      throw new Error("Unexpected Convex Auth email");
    }

    const lifetimeMs = EMAILS[purpose].minutes * 60_000;
    const code = createCode();
    await deleteCodes(ctx, email, purpose);
    const id = await ctx.db.insert("authEmailCodes", {
      email: emailKey(email),
      purpose,
      code,
      linkCode,
      attemptsLeft: CODE_ATTEMPTS,
      expiresAt: Date.now() + lifetimeMs,
    });
    await ctx.scheduler.runAfter(
      lifetimeMs,
      internal.authEmails.deleteExpiredCode,
      { id },
    );
    return await ctx.scheduler.runAfter(0, internal.authEmails.deliverCode, {
      email,
      purpose,
      code,
    });
  },
});

export const deleteExpiredCode = internalMutation({
  args: { id: v.id("authEmailCodes") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if ((await ctx.db.get(id)) !== null) await ctx.db.delete(id);
    return null;
  },
});

export const deliverCode = internalAction({
  args: { email: v.string(), purpose: purposeValidator, code: v.string() },
  returns: v.null(),
  handler: async (_ctx, { email, purpose, code }) => {
    const { subject, message, minutes } = EMAILS[purpose];
    await sendEmail({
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
  },
});

export const deliverNotice = internalAction({
  args: { email: v.string(), subject: v.string(), text: v.string() },
  returns: v.null(),
  handler: async (_ctx, { email, subject, text }) => {
    await sendEmail({ to: email, subject, text });
    return null;
  },
});

export const sendAccountCreationEmail = internalAction({
  args: {
    email: v.string(),
    userId: v.id("users"),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendEmail({
      to: "nicuchiciuc@gmail.com",
      subject: "New account created on ChessMerge",
      text: `New account created: ${args.email}\nUser ID: ${args.userId}`,
    });

    return null;
  },
});

/**
 * The long code behind a short one, or null when the code is wrong or expired.
 * A right code stays usable until it expires, so that a refused new password
 * does not need another email. Convex Auth accepts the long code only once.
 */
export async function redeemCode(
  ctx: MutationCtx,
  email: string,
  purpose: Purpose,
  code: string,
): Promise<string | null> {
  const row = await ctx.db
    .query("authEmailCodes")
    .withIndex("email_and_purpose", (q) =>
      q.eq("email", emailKey(email)).eq("purpose", purpose),
    )
    .unique();
  if (row === null || row.attemptsLeft === 0 || row.expiresAt <= Date.now()) {
    return null;
  }
  if (row.code !== code) {
    await ctx.db.patch(row._id, { attemptsLeft: row.attemptsLeft - 1 });
    return null;
  }
  return row.linkCode;
}

/** Deletes the codes of an address, for one flow or for both. */
export async function deleteCodes(
  ctx: MutationCtx,
  email: string,
  purpose?: Purpose,
) {
  const rows = await ctx.db
    .query("authEmailCodes")
    .withIndex("email_and_purpose", (q) => {
      const byEmail = q.eq("email", emailKey(email));
      return purpose === undefined ? byEmail : byEmail.eq("purpose", purpose);
    })
    .collect();
  for (const row of rows) await ctx.db.delete(row._id);
}

function emailKey(email: string): string {
  return email.trim().toLowerCase().normalize("NFC");
}

/** A uniform random code: 10 ** 8 divides the kept range evenly. */
function createCode(): string {
  const range = 10 ** CODE_LENGTH;
  const limit = Math.floor(2 ** 32 / range) * range;
  const random = new Uint32Array(1);
  do crypto.getRandomValues(random);
  while (random[0] >= limit);
  return String(random[0] % range).padStart(CODE_LENGTH, "0");
}
