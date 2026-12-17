/** The sign-up and password reset that the sign-in form calls. */
import { v, type Infer } from "convex/values";

import { api, components, internal } from "./_generated/api";
import { mutation } from "./_generated/server";
import { redeemCode } from "./authEmails";
import { findUserByName, usernameKey, validateUsername } from "./publicPlayers";

const flowErrorValidator = v.object({
  status: v.literal("error"),
  error: v.string(),
});
const signedInValidator = v.union(
  v.object({
    status: v.literal("complete"),
    tokens: v.object({
      accessToken: v.string(),
      refreshToken: v.string(),
      refreshTokenExpiresAt: v.number(),
      userId: v.string(),
    }),
  }),
  flowErrorValidator,
);
const startedValidator = v.union(
  v.object({ status: v.literal("started"), browserSecret: v.string() }),
  flowErrorValidator,
);

export const startSignUp = mutation({
  args: { email: v.string(), password: v.string(), username: v.string() },
  returns: startedValidator,
  handler: async (ctx, args): Promise<Infer<typeof startedValidator>> => {
    const name = validateUsername(args.username);
    if ((await findUserByName(ctx, name)) !== null) {
      return { status: "error", error: "USERNAME_TAKEN" };
    }
    const result = await ctx.runMutation(api.auth.signUpWithEmailPassword, {
      email: args.email,
      password: args.password,
    });
    return result.success
      ? { status: "started", browserSecret: result.browserSecret }
      : { status: "error", error: result.userError.error };
  },
});

export const completeSignUp = mutation({
  args: {
    email: v.string(),
    code: v.string(),
    browserSecret: v.string(),
    username: v.string(),
  },
  returns: signedInValidator,
  handler: async (ctx, args): Promise<Infer<typeof signedInValidator>> => {
    const name = validateUsername(args.username);
    const emailCode = await redeemCode(ctx, args.email, "signUp", args.code);
    if (emailCode === null) return { status: "error", error: "INCORRECT_CODE" };

    const result = await ctx.runMutation(
      api.auth.completeSignUpWithEmailPassword,
      { emailCode, browserSecret: args.browserSecret },
    );
    if (result.status === "error") {
      return { status: "error", error: result.userError.error };
    }

    const userId = ctx.db.normalizeId("users", result.tokens.userId);
    const email = await ctx.runQuery(
      components.authEmail.verifiedEmails.getPrimaryEmail,
      { userId: result.tokens.userId },
    );
    if (userId === null || email === null) {
      throw new Error("The completed sign-up has no user or email");
    }
    // Someone can take the name while the code is on its way. The player then
    // keeps the default name and can choose another in the settings.
    const nameIsFree = (await findUserByName(ctx, name)) === null;
    await ctx.db.patch(userId, {
      email,
      emailVerificationTime: Date.now(),
      ...(nameIsFree ? { name, usernameKey: usernameKey(name) } : {}),
    });
    await ctx.scheduler.runAfter(
      0,
      internal.authEmails.sendAccountCreationEmail,
      { email, userId },
    );
    return { status: "complete", tokens: result.tokens };
  },
});

export const completePasswordReset = mutation({
  args: {
    email: v.string(),
    code: v.string(),
    browserSecret: v.string(),
    newPassword: v.string(),
  },
  returns: signedInValidator,
  handler: async (ctx, args): Promise<Infer<typeof signedInValidator>> => {
    const emailCode = await redeemCode(ctx, args.email, "recovery", args.code);
    if (emailCode === null) return { status: "error", error: "INCORRECT_CODE" };

    const result = await ctx.runMutation(api.auth.completePasswordRecovery, {
      emailCode,
      browserSecret: args.browserSecret,
      newPassword: args.newPassword,
    });
    return result.status === "error"
      ? { status: "error", error: result.userError.error }
      : { status: "complete", tokens: result.tokens };
  },
});
