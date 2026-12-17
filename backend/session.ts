import * as Convex from "@alchemy.run/convex/Server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Auth } from "./components.ts";
import { refuse } from "./errors.ts";
import { type ActiveUser, isDeletedUser } from "./players.ts";
import { Users } from "./tables.ts";

/** The signed-in player. None for a visitor, an ended session or a deleted account. */
export const currentUser = Effect.gen(function* () {
  const identity = yield* Convex.identity;
  if (Option.isNone(identity)) return Option.none<ActiveUser>();

  // The token names a session, which Convex Auth ends on sign-out.
  const session = yield* Convex.callQuery(Auth.api.public.getSession, {
    sessionId: identity.value.subject,
  });
  if (session === null) return Option.none<ActiveUser>();
  const userId = yield* Users.normalizeId(session.userId);
  if (Option.isNone(userId)) return Option.none<ActiveUser>();

  const user = yield* Users.get(userId.value);
  return Option.filter(
    user,
    (found): found is ActiveUser => !isDeletedUser(found),
  );
});

export const requireUser = currentUser.pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.fail(refuse("Not authenticated")),
      onSome: Effect.succeed,
    }),
  ),
);
