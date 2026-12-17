import * as Convex from "@alchemy.run/convex/Server";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { refuse, Refused } from "./errors.ts";
import { startGame } from "./games.ts";
import { isDeletedUser, PublicPlayer, publicPlayer } from "./players.ts";
import { currentUser, requireUser } from "./session.ts";
import { Challenges, Games, Users } from "./tables.ts";

const here = { main: import.meta.url };

const CHALLENGE_EXPIRY_MS = 24 * 60 * 60 * 1_000;
const CREATION_COOLDOWN_MS = 30 * 1_000;

class CreateChallenge extends Convex.Mutation<CreateChallenge>()(
  "challenges:createChallenge",
  {
    args: Schema.Struct({}),
    returns: Schema.Struct({
      challengeId: Challenges.Id,
      expiresAt: Schema.Number,
    }),
    error: Refused,
  },
) {}

const CreateChallengeLive = Layer.succeed(
  CreateChallenge,
  Effect.fn(function* () {
    const { _id: creatorId } = yield* requireUser;
    const now = yield* Clock.currentTimeMillis;
    const latest = Option.getOrUndefined(
      yield* Challenges.query((q) =>
        q
          .withIndex("by_creatorId", (r) => r.eq("creatorId", creatorId))
          .order("desc"),
      ).first,
    );

    if (latest?.status === "waiting" && latest.expiresAt > now) {
      return { challengeId: latest._id, expiresAt: latest.expiresAt };
    }
    if (latest && now - latest._creationTime < CREATION_COOLDOWN_MS) {
      return yield* refuse("Challenge creation is on cooldown");
    }
    if (latest?.status === "waiting") {
      yield* Challenges.patch(latest._id, { status: "expired" });
    }

    const expiresAt = now + CHALLENGE_EXPIRY_MS;
    const challengeId = yield* Challenges.insert({
      creatorId,
      status: "waiting",
      expiresAt,
    });
    return { challengeId, expiresAt };
  }),
);

class GetChallenge extends Convex.Query<GetChallenge>()(
  "challenges:getChallenge",
  {
    args: Schema.Struct({ challengeId: Schema.String }),
    returns: Schema.NullOr(
      Schema.Union([
        Schema.Struct({
          status: Schema.Literals(["waiting", "canceled", "expired"]),
          expiresAt: Schema.Number,
          viewerRole: Schema.Literals(["creator", "guest"]),
          creator: PublicPlayer,
        }),
        Schema.Struct({ status: Schema.Literal("joined"), gameId: Games.Id }),
      ]),
    ),
  },
) {}

const GetChallengeLive = Layer.succeed(
  GetChallenge,
  Effect.fn(function* ({ challengeId }) {
    const id = yield* Challenges.normalizeId(challengeId);
    if (Option.isNone(id)) return null;
    const challenge = Option.getOrUndefined(yield* Challenges.get(id.value));
    if (!challenge) return null;
    const { status, creatorId } = challenge;
    if (status === "joined") return { status, gameId: challenge.gameId };

    const viewer = yield* currentUser;
    const creator = yield* Users.get(creatorId);
    const isCreator = Option.isSome(viewer) && viewer.value._id === creatorId;
    return {
      status,
      expiresAt: challenge.expiresAt,
      viewerRole: isCreator ? "creator" : "guest",
      creator: publicPlayer(Option.getOrUndefined(creator)),
    } as const;
  }),
);

class JoinChallenge extends Convex.Mutation<JoinChallenge>()(
  "challenges:joinChallenge",
  {
    args: Schema.Struct({ challengeId: Challenges.Id }),
    returns: Schema.Struct({ gameId: Games.Id }),
    error: Refused,
  },
) {}

const JoinChallengeLive = Layer.succeed(
  JoinChallenge,
  Effect.fn(function* ({ challengeId }) {
    const { _id: guestId } = yield* requireUser;
    const challenge = Option.getOrUndefined(yield* Challenges.get(challengeId));
    if (!challenge) return yield* refuse("Challenge unavailable");
    const { creatorId, expiresAt } = challenge;
    const creator = yield* Users.get(creatorId);
    if (Option.isNone(creator) || isDeletedUser(creator.value)) {
      return yield* refuse("Challenge unavailable");
    }
    if (creatorId === guestId) {
      return yield* refuse("Cannot join your own challenge");
    }

    if (challenge.status === "joined") {
      const { gameId } = challenge;
      const game = yield* Games.get(gameId);
      return Option.isSome(game) && game.value.blackPlayerId === guestId
        ? { gameId }
        : yield* refuse("Challenge unavailable");
    }
    const now = yield* Clock.currentTimeMillis;
    if (challenge.status !== "waiting" || expiresAt <= now) {
      return yield* refuse("Challenge unavailable");
    }

    const gameId = yield* startGame(creatorId, guestId);
    yield* Challenges.replace(challengeId, {
      creatorId,
      status: "joined",
      expiresAt,
      gameId,
    });
    return { gameId };
  }),
);

class CancelChallenge extends Convex.Mutation<CancelChallenge>()(
  "challenges:cancelChallenge",
  {
    args: Schema.Struct({ challengeId: Challenges.Id }),
    returns: Schema.Null,
    error: Refused,
  },
) {}

const CancelChallengeLive = Layer.succeed(
  CancelChallenge,
  Effect.fn(function* ({ challengeId }) {
    const user = yield* requireUser;
    const challenge = Option.getOrUndefined(yield* Challenges.get(challengeId));
    if (!challenge) return yield* refuse("Challenge unavailable");
    if (challenge.creatorId !== user._id) {
      return yield* refuse("Only the creator can cancel this challenge");
    }
    if (challenge.status === "joined") {
      return yield* refuse("Joined challenges cannot be canceled");
    }
    if (challenge.status === "waiting") {
      const now = yield* Clock.currentTimeMillis;
      yield* Challenges.patch(challengeId, {
        status: challenge.expiresAt <= now ? "expired" : "canceled",
      });
    }
    return null;
  }),
);

export const createChallenge = Convex.serve(
  CreateChallenge,
  CreateChallengeLive,
  here,
);
export const getChallenge = Convex.serve(GetChallenge, GetChallengeLive, here);
export const joinChallenge = Convex.serve(
  JoinChallenge,
  JoinChallengeLive,
  here,
);
export const cancelChallenge = Convex.serve(
  CancelChallenge,
  CancelChallengeLive,
  here,
);

export const challengeFunctions = [
  createChallenge,
  getChallenge,
  joinChallenge,
  cancelChallenge,
] as const;
