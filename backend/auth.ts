import * as Convex from "@alchemy.run/convex/Server";
import { setupAnonymous } from "@convex-dev/auth/methods/anonymous/server";
import { setupEmailPassword } from "@convex-dev/auth/methods/email-password/server";
import { setupConvexAuth } from "@convex-dev/auth/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CreateGuest, CreateMember } from "./accounts.ts";
import { AUTH_EMAIL_LINKS, SendAuthEmail } from "./authEmails.ts";
import { Auth, AuthAnonymous, AuthEmail, AuthPassword } from "./components.ts";
import { PublicPlayer, publicPlayer } from "./players.ts";
import { currentUser } from "./session.ts";
import { Users } from "./tables.ts";

const here = { main: import.meta.url };

const auth = setupConvexAuth({ component: Auth.api });

const { signInAnonymously } = setupAnonymous(auth, {
  component: AuthAnonymous.api,
}).attachUserCallbacks({
  createUser: Convex.reference(CreateGuest),
});

// The browser starts a sign-up and completes both emailed flows through
// authFlows.ts, which adds the username and the typed codes.
const emailPassword = setupEmailPassword(auth, {
  component: AuthEmail.api,
  passwordComponent: AuthPassword.api,
  emailSender: {
    // The only sender kind of Convex Auth 2.1. `SendAuthEmail` takes the
    // arguments of Resend's `sendEmail` and sends through Cloudflare.
    kind: "resend",
    sendEmail: Convex.reference(SendAuthEmail),
    apiKey: "",
    from: "",
  },
  urls: AUTH_EMAIL_LINKS,
}).attachUserCallbacks({
  createUser: Convex.reference(CreateMember),
});

class LoggedInUser extends Convex.Query<LoggedInUser>()("auth:loggedInUser", {
  args: Schema.Struct({}),
  returns: Schema.NullOr(
    Schema.Struct({ _id: Users.Id, ...PublicPlayer.fields }),
  ),
}) {}

const LoggedInUserLive = Layer.succeed(LoggedInUser, () =>
  currentUser.pipe(
    Effect.map(
      Option.match({
        onNone: () => null,
        onSome: (user) => ({ _id: user._id, ...publicPlayer(user) }),
      }),
    ),
  ),
);

export const loggedInUser = Convex.serve(LoggedInUser, LoggedInUserLive, here);

// The functions of Convex Auth, as they are.
export const signOut = Convex.serve("auth:signOut", auth.signOut, here);
export const refreshSession = Convex.serve(
  "auth:refreshSession",
  auth.refreshSession,
  here,
);
export const isAuthenticated = Convex.serve(
  "auth:isAuthenticated",
  auth.isAuthenticated,
  here,
);
export const signInAsGuest = Convex.serve(
  "auth:signInAnonymously",
  signInAnonymously,
  here,
);
export const signIn = Convex.serve(
  "auth:signInWithEmailPassword",
  emailPassword.signInWithEmailPassword,
  here,
);
export const signUp = Convex.serve(
  "auth:signUpWithEmailPassword",
  emailPassword.signUpWithEmailPassword,
  here,
);
export const completeSignUp = Convex.serve(
  "auth:completeSignUpWithEmailPassword",
  emailPassword.completeSignUpWithEmailPassword,
  here,
);
export const startRecovery = Convex.serve(
  "auth:startPasswordRecovery",
  emailPassword.startPasswordRecovery,
  here,
);
export const completeRecovery = Convex.serve(
  "auth:completePasswordRecovery",
  emailPassword.completePasswordRecovery,
  here,
);

export const authFunctions = [
  loggedInUser,
  signOut,
  refreshSession,
  isAuthenticated,
  signInAsGuest,
  signIn,
  signUp,
  completeSignUp,
  startRecovery,
  completeRecovery,
] as const;
