import * as Convex from "@alchemy.run/convex/Server";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ACCOUNT_DELETION_CONFIRMATION } from "../lib/accountDeletion.ts";
import { deleteCodes } from "./authEmails.ts";
import { Auth, AuthEmail, AuthPassword } from "./components.ts";
import { Refused } from "./errors.ts";
import {
  createGuestName,
  isDeletedUser,
  usernameKey,
  usersNamed,
  validateUsername,
} from "./players.ts";
import { requireUser } from "./session.ts";
import { Challenges, Games, Users } from "./tables.ts";

const here = { main: import.meta.url };

const GAME_BATCH = 48;

const newUserArgs = <const Method extends string>(method: Method) =>
  Schema.Struct({
    method: Schema.Struct({
      name: Schema.Literal(method),
      profile: Schema.Struct({}),
    }),
  });

/** The user of a new guest session. Convex Auth calls it. */
export class CreateGuest extends Convex.Mutation<CreateGuest>()(
  "accounts:createGuest",
  { args: newUserArgs("anonymous"), returns: Users.Id, internal: true },
) {}

const CreateGuestLive = Layer.succeed(
  CreateGuest,
  Effect.fn(function* () {
    const name = yield* createGuestName;
    if ((yield* usersNamed(name)).length > 0) {
      return yield* Effect.die(new Error("Username already taken"));
    }
    return yield* Users.insert({
      isAnonymous: true,
      name,
      usernameKey: usernameKey(name),
    });
  }),
);

/**
 * The user of a new sign-up. Convex Auth calls it before the email is
 * verified, so it claims no name: `CompleteSignUp` sets the name and email.
 */
export class CreateMember extends Convex.Mutation<CreateMember>()(
  "accounts:createMember",
  { args: newUserArgs("emailPassword"), returns: Users.Id, internal: true },
) {}

class UpdateName extends Convex.Mutation<UpdateName>()("accounts:updateName", {
  args: Schema.Struct({ name: Schema.String }),
  returns: Schema.Union([
    Schema.Struct({ status: Schema.Literal("updated"), name: Schema.String }),
    Schema.Struct({ status: Schema.Literal("taken") }),
  ]),
  error: Refused,
}) {}

const UpdateNameLive = Layer.succeed(
  UpdateName,
  Effect.fn(function* (args) {
    const user = yield* requireUser;
    const name = yield* validateUsername(args.name);
    const matches = yield* usersNamed(name);
    if (matches.some((match) => match._id !== user._id)) {
      return { status: "taken" } as const;
    }
    yield* Users.patch(user._id, { name, usernameKey: usernameKey(name) });
    return { status: "updated", name } as const;
  }),
);

/** Ends the games of a deleted account, a batch at a time. */
class CleanupDeletedAccount extends Convex.Mutation<CleanupDeletedAccount>()(
  "accounts:cleanupDeletedAccount",
  {
    args: Schema.Struct({ userId: Users.Id }),
    returns: Schema.Null,
    internal: true,
  },
) {}

const CleanupDeletedAccountLive = Layer.succeed(
  CleanupDeletedAccount,
  Effect.fn(function* ({ userId }) {
    const user = yield* Users.get(userId);
    if (Option.isNone(user) || !isDeletedUser(user.value)) return null;

    const asWhite = yield* Games.query((q) =>
      q.withIndex("by_white_player_and_status", (r) =>
        r.eq("whitePlayerId", userId).eq("status", "active"),
      ),
    ).take(GAME_BATCH);
    const asBlack = yield* Games.query((q) =>
      q.withIndex("by_black_player_and_status", (r) =>
        r.eq("blackPlayerId", userId).eq("status", "active"),
      ),
    ).take(GAME_BATCH);

    const now = yield* Clock.currentTimeMillis;
    // A practice game of older versions has the player on both sides.
    const games = new Map(
      [...asWhite, ...asBlack].map((game) => [game._id, game]),
    );
    for (const game of games.values()) {
      const wasPlayed =
        game.blackPlayerId !== undefined &&
        game.blackPlayerId !== game.whitePlayerId;
      yield* Games.patch(game._id, {
        ...(wasPlayed
          ? {
              status: "completed",
              winner: game.whitePlayerId === userId ? "b" : "w",
              gameEndReason: "resignation",
            }
          : {
              status: "abandoned",
              winner: undefined,
              gameEndReason: undefined,
            }),
        rematchOfferedBy: undefined,
        rematchGameId: undefined,
        lastMoveAt: now,
      });
    }

    if (asWhite.length === GAME_BATCH || asBlack.length === GAME_BATCH) {
      yield* Convex.schedule(CleanupDeletedAccount, { userId });
    }
    return null;
  }),
);

class DeleteAccount extends Convex.Mutation<DeleteAccount>()(
  "accounts:deleteAccount",
  {
    args: Schema.Struct({
      confirmation: Schema.Literal(ACCOUNT_DELETION_CONFIRMATION),
    }),
    returns: Schema.Null,
    error: Refused,
  },
) {}

const DeleteAccountLive = Layer.succeed(
  DeleteAccount,
  Effect.fn(function* () {
    const user = yield* requireUser;
    const userId = user._id;
    yield* Convex.callMutation(AuthEmail.api.verifiedEmails.deleteUser, {
      userId,
    });
    if (!user.isAnonymous) {
      // The password component cannot delete a password. A random one erases
      // the hash of the player's own.
      yield* Convex.callMutation(
        AuthPassword.api.public._internal_dangerous_setPassword,
        {
          userId,
          password: `${crypto.randomUUID()}${crypto.randomUUID()}`,
          minimumLength: 10,
        },
      );
    }
    if (user.email) yield* deleteCodes(user.email);
    const sessions = yield* Convex.callQuery(Auth.api.public.listSessions, {
      userId,
    });
    yield* Convex.callMutation(Auth.api.public.revokeSessions, {
      sessionIds: sessions.map(({ sessionId }) => sessionId),
    });

    const waiting = yield* Challenges.query((q) =>
      q.withIndex("by_creatorId_and_status", (r) =>
        r.eq("creatorId", userId).eq("status", "waiting"),
      ),
    ).collect;
    yield* Effect.forEach(waiting, (challenge) =>
      Challenges.patch(challenge._id, { status: "canceled" }),
    );

    yield* Users.replace(userId, {
      deletedAt: yield* Clock.currentTimeMillis,
    });
    yield* Convex.schedule(CleanupDeletedAccount, { userId });
    return null;
  }),
);

export const createGuest = Convex.serve(CreateGuest, CreateGuestLive, here);
export const createMember = Convex.serve(
  CreateMember,
  Layer.succeed(CreateMember, () => Users.insert({})),
  here,
);
export const updateName = Convex.serve(UpdateName, UpdateNameLive, here);
export const deleteAccount = Convex.serve(
  DeleteAccount,
  DeleteAccountLive,
  here,
);
export const cleanupDeletedAccount = Convex.serve(
  CleanupDeletedAccount,
  CleanupDeletedAccountLive,
  here,
);

export const accountFunctions = [
  createGuest,
  createMember,
  updateName,
  deleteAccount,
  cleanupDeletedAccount,
] as const;
