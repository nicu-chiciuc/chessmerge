/** The sign-up and password reset that the sign-in form calls. */
import * as Convex from "@alchemy.run/convex/Server";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { authFunctions } from "./auth.ts";
import { redeemCode, SendAccountCreationEmail } from "./authEmails.ts";
import { AuthEmail } from "./components.ts";
import { Refused } from "./errors.ts";
import { usernameKey, usersNamed, validateUsername } from "./players.ts";
import { Users } from "./tables.ts";

const here = { main: import.meta.url };

const { auth } = Convex.api<typeof authFunctions>();

const FlowError = Schema.Struct({
  status: Schema.Literal("error"),
  error: Schema.String,
});
const SignedIn = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("complete"),
    tokens: Schema.Struct({
      accessToken: Schema.String,
      refreshToken: Schema.String,
      refreshTokenExpiresAt: Schema.Number,
      userId: Schema.String,
    }),
  }),
  FlowError,
]);

const flowError = (error: string) => ({ status: "error", error }) as const;

class StartSignUp extends Convex.Mutation<StartSignUp>()(
  "authFlows:startSignUp",
  {
    args: Schema.Struct({
      email: Schema.String,
      password: Schema.String,
      username: Schema.String,
    }),
    returns: Schema.Union([
      Schema.Struct({
        status: Schema.Literal("started"),
        browserSecret: Schema.String,
      }),
      FlowError,
    ]),
    error: Refused,
  },
) {}

const StartSignUpLive = Layer.succeed(
  StartSignUp,
  Effect.fn(function* ({ email, password, username }) {
    const name = yield* validateUsername(username);
    if ((yield* usersNamed(name)).length > 0) {
      return flowError("USERNAME_TAKEN");
    }
    const result = yield* Convex.callMutation(auth.signUpWithEmailPassword, {
      email,
      password,
    });
    return result.success
      ? ({ status: "started", browserSecret: result.browserSecret } as const)
      : flowError(result.userError.error);
  }),
);

class CompleteSignUp extends Convex.Mutation<CompleteSignUp>()(
  "authFlows:completeSignUp",
  {
    args: Schema.Struct({
      email: Schema.String,
      code: Schema.String,
      browserSecret: Schema.String,
      username: Schema.String,
    }),
    returns: SignedIn,
    error: Refused,
  },
) {}

const CompleteSignUpLive = Layer.succeed(
  CompleteSignUp,
  Effect.fn(function* (args) {
    const name = yield* validateUsername(args.username);
    const emailCode = yield* redeemCode(args.email, "signUp", args.code);
    if (Option.isNone(emailCode)) return flowError("INCORRECT_CODE");

    const result = yield* Convex.callMutation(
      auth.completeSignUpWithEmailPassword,
      { emailCode: emailCode.value, browserSecret: args.browserSecret },
    );
    if (result.status === "error") return flowError(result.userError.error);

    const { tokens } = result;
    const userId = yield* Users.normalizeId(tokens.userId);
    const email = yield* Convex.callQuery(
      AuthEmail.api.verifiedEmails.getPrimaryEmail,
      { userId: tokens.userId },
    );
    if (Option.isNone(userId) || email === null) {
      return yield* Effect.die(
        new Error("The completed sign-up has no user or email"),
      );
    }
    // Someone can take the name while the code is on its way. The player then
    // keeps the default name and can choose another in the settings.
    const nameIsFree = (yield* usersNamed(name)).length === 0;
    yield* Users.patch(userId.value, {
      email,
      emailVerificationTime: yield* Clock.currentTimeMillis,
      ...(nameIsFree && { name, usernameKey: usernameKey(name) }),
    });
    yield* Convex.schedule(SendAccountCreationEmail, {
      email,
      userId: userId.value,
    });
    return { status: "complete", tokens } as const;
  }),
);

class CompletePasswordReset extends Convex.Mutation<CompletePasswordReset>()(
  "authFlows:completePasswordReset",
  {
    args: Schema.Struct({
      email: Schema.String,
      code: Schema.String,
      browserSecret: Schema.String,
      newPassword: Schema.String,
    }),
    returns: SignedIn,
  },
) {}

const CompletePasswordResetLive = Layer.succeed(
  CompletePasswordReset,
  Effect.fn(function* ({ email, code, browserSecret, newPassword }) {
    const emailCode = yield* redeemCode(email, "recovery", code);
    if (Option.isNone(emailCode)) return flowError("INCORRECT_CODE");

    const result = yield* Convex.callMutation(auth.completePasswordRecovery, {
      emailCode: emailCode.value,
      browserSecret,
      newPassword,
    });
    return result.status === "error"
      ? flowError(result.userError.error)
      : ({ status: "complete", tokens: result.tokens } as const);
  }),
);

export const startSignUp = Convex.serve(StartSignUp, StartSignUpLive, here);
export const completeSignUp = Convex.serve(
  CompleteSignUp,
  CompleteSignUpLive,
  here,
);
export const completePasswordReset = Convex.serve(
  CompletePasswordReset,
  CompletePasswordResetLive,
  here,
);

export const authFlowFunctions = [
  startSignUp,
  completeSignUp,
  completePasswordReset,
] as const;
