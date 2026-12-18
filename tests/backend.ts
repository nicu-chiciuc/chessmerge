import { registerAnonymous } from "@convex-dev/auth/components/anonymous/test";
import { registerEmail } from "@convex-dev/auth/components/email/test";
import { registerPassword } from "@convex-dev/auth/components/password/test";
import { registerCore, sessionIdentity } from "@convex-dev/auth/test";
import * as Convex from "@alchemy.run/convex/Server";
import { defineTestApp, type TestConvexForDataModel } from "convex-test";
import type {
  DataModelFromSchemaDefinition,
  GenericMutationCtx,
  GenericDataModel,
} from "convex/server";
import { expect } from "vitest";

import type { Id } from "../backend/api.ts";
import { Auth, AuthEmail, AuthPassword } from "../backend/components.ts";
import { functions } from "../backend/functions.ts";
import { schema } from "../backend/tables.ts";

export type { Id };
export type ChessMergeTest = TestConvexForDataModel<
  DataModelFromSchemaDefinition<typeof schema>
>;

/** The functions of the backend, as `convex-test` loads them. */
const app = defineTestApp({ schema }).defineModules(Convex.modules(functions));
export const { api, internal } = app;

/** The functions of the Convex Auth components that the tests call. */
export const components = {
  auth: Auth.api,
  authEmail: AuthEmail.api,
  authPassword: AuthPassword.api,
};

/** A test backend with the Convex Auth components of the app. */
export function createBackend(): ChessMergeTest {
  // Convex Auth checks the issuer of its tokens against this address.
  process.env.CONVEX_CLOUD_URL = "https://chessmerge-test.convex.cloud";
  const t = app.createTest();
  registerCore(t);
  registerAnonymous(t);
  registerEmail(t);
  registerPassword(t);
  // Convex Auth limits sign-in attempts per address.
  return t.withRequestMetadata({ ip: "203.0.113.1" });
}

/**
 * Calls functions as this user, with a real session: a token of Convex Auth
 * names the session, not the user.
 */
export async function signInAs(t: ChessMergeTest, userId: Id<"users">) {
  const tokens = await t.mutation(
    components.auth.public._internal_dangerous_signIn,
    {
      claims: { method: "test", profile: {} },
      componentPath: "authAnonymous",
      userId,
      accessTokenTtlSeconds: 60,
      refreshInactivityTimeoutSeconds: 3600,
      sessionMaxLifetimeSeconds: 3600,
    },
  );
  return t.withIdentity(sessionIdentity(tokens));
}

/**
 * Matches a time written by a function. `convex-test` starts each transaction
 * after the last commit, so it can read 1 ms more than a stopped clock.
 */
export function about(time: number): number {
  return expect.closeTo(time, -1) as number;
}

/**
 * Gives the user this verified email, as the import of the accounts from
 * before Convex Auth 2 did. The component has no function for it.
 */
export async function addVerifiedEmail(
  t: ChessMergeTest,
  userId: Id<"users">,
  email: string,
) {
  // Exists in `convex-test`, but not in its types.
  const { runInComponent } = t as unknown as {
    runInComponent: (
      component: string,
      run: (ctx: GenericMutationCtx<GenericDataModel>) => Promise<unknown>,
    ) => Promise<unknown>;
  };
  await runInComponent("authEmail", (ctx) =>
    ctx.db.insert("verifiedEmails", {
      userId,
      email,
      normalizedEmail: email,
      isPrimary: true,
    }),
  );
}
