import { registerAnonymous } from "@convex-dev/auth/components/anonymous/test";
import { registerEmail } from "@convex-dev/auth/components/email/test";
import { registerPassword } from "@convex-dev/auth/components/password/test";
import { registerCore, sessionIdentity } from "@convex-dev/auth/test";
import { convexTest, type TestConvexForDataModel } from "convex-test";
import type { GenericMutationCtx, GenericDataModel } from "convex/server";
import { expect } from "vitest";

import { components } from "../convex/_generated/api";
import type { DataModel, Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

export type ChessMergeTest = TestConvexForDataModel<DataModel>;

const modules = import.meta.glob("../convex/**/*.*s");

/** A test backend with the Convex Auth components of convex.config.ts. */
export function createBackend(): ChessMergeTest {
  // Convex Auth checks the issuer of its tokens against this address.
  process.env.CONVEX_CLOUD_URL = "https://chessmerge-test.convex.cloud";
  const t = convexTest(schema, modules);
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
