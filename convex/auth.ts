import { setupAnonymous } from "@convex-dev/auth/methods/anonymous/server";
import { setupEmailPassword } from "@convex-dev/auth/methods/email-password/server";
import { getAuthUserId, setupConvexAuth } from "@convex-dev/auth/server";
import type { FunctionReference } from "convex/server";
import { v } from "convex/values";

import { components, internal } from "./_generated/api";
import { query } from "./_generated/server";
import { AUTH_EMAIL_LINKS } from "./authEmails";
import { isDeletedUser } from "./authUser";
import { getPublicPlayer } from "./publicPlayers";

const auth = setupConvexAuth({ component: components.auth });

export const { signOut, refreshSession, isAuthenticated } = auth;

export const { signInAnonymously } = setupAnonymous(auth, {
  component: components.authAnonymous,
}).attachUserCallbacks({ createUser: internal.accounts.createGuest });

// The annotation breaks a type cycle between `internal` and this file.
const sendAuthEmail: FunctionReference<"mutation", "internal"> =
  internal.authEmails.sendAuthEmail;

// The browser starts a sign-up and completes both emailed flows through
// authFlows.ts, which adds the username and the typed codes.
export const {
  signInWithEmailPassword,
  signUpWithEmailPassword,
  completeSignUpWithEmailPassword,
  startPasswordRecovery,
  completePasswordRecovery,
} = setupEmailPassword(auth, {
  component: components.authEmail,
  passwordComponent: components.authPassword,
  emailSender: {
    // The only sender kind of Convex Auth 2.1. `sendAuthEmail` takes the
    // arguments of Resend's `sendEmail` and sends through Cloudflare.
    kind: "resend",
    sendEmail: sendAuthEmail,
    apiKey: "",
    from: "",
  },
  urls: AUTH_EMAIL_LINKS,
}).attachUserCallbacks({ createUser: internal.accounts.createMember });

export const loggedInUser = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("users"),
      name: v.string(),
      isGuest: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return null;
    }
    const user = await ctx.db.get(userId);
    if (!user || isDeletedUser(user)) {
      return null;
    }
    return { _id: user._id, ...getPublicPlayer(user) };
  },
});
