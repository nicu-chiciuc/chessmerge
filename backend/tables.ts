import * as Convex from "@alchemy.run/convex/Server";
import * as Schema from "effect/Schema";

const Color = Schema.Literals(["w", "b"]);

export const Users = Convex.Table(
  "users",
  Schema.Union([
    Schema.Struct({
      name: Schema.optional(Schema.String),
      usernameKey: Schema.optional(Schema.String),
      image: Schema.optional(Schema.String),
      email: Schema.optional(Schema.String),
      emailVerificationTime: Schema.optional(Schema.Number),
      phone: Schema.optional(Schema.String),
      phoneVerificationTime: Schema.optional(Schema.Number),
      isAnonymous: Schema.optional(Schema.Boolean),
    }),
    Schema.Struct({ deletedAt: Schema.Number }),
  ]),
  (table) =>
    table
      .index("email", ["email"])
      .index("phone", ["phone"])
      .index("username", ["usernameKey"]),
);

export const Games = Convex.Table(
  "games",
  Schema.Struct({
    whitePlayerId: Users.Id,
    blackPlayerId: Schema.optional(Users.Id),
    // Retained for stored remote-practice games. New practice is local.
    isPracticeGame: Schema.optional(Schema.Boolean),
    status: Schema.Literals(["waiting", "active", "completed", "abandoned"]),
    winner: Schema.optional(Schema.Literals(["w", "b", "draw"])),
    /** A `GameState` of lib/chessmerge.ts, as JSON. */
    gameState: Schema.String,
    /** Each `Move` of lib/chessmerge.ts, as JSON. */
    moveHistory: Schema.Array(Schema.String),
    lastMoveAt: Schema.Number,
    rematchOfferedBy: Schema.optional(Users.Id),
    rematchGameId: Schema.optional(Convex.Id("games")),
    gameEndReason: Schema.optional(
      Schema.Literals([
        "checkmate",
        "stalemate",
        "resignation",
        "timeout",
        "draw_agreement",
      ]),
    ),
    // Legacy clock fields stay optional so stored games continue to validate.
    // New games are untimed challenges.
    timeControl: Schema.optional(
      Schema.Struct({
        initialTimeMs: Schema.Number,
        incrementMs: Schema.Number,
      }),
    ),
    moveTimestamps: Schema.optional(Schema.Array(Schema.Number)),
    gameStartedAt: Schema.optional(Schema.Number),
    scheduledTimeoutId: Schema.optional(Convex.Id("_scheduled_functions")),
  }),
  (table) =>
    table
      .index("by_player", ["whitePlayerId"])
      .index("by_black_player", ["blackPlayerId"])
      .index("by_white_player_and_status", ["whitePlayerId", "status"])
      .index("by_black_player_and_status", ["blackPlayerId", "status"])
      .index("by_status_and_last_move", ["status", "lastMoveAt"]),
);

const challenge = { creatorId: Users.Id, expiresAt: Schema.Number };

export const Challenges = Convex.Table(
  "challenges",
  Schema.Union([
    Schema.Struct({ ...challenge, status: Schema.Literal("waiting") }),
    Schema.Struct({
      ...challenge,
      status: Schema.Literal("joined"),
      gameId: Games.Id,
    }),
    Schema.Struct({ ...challenge, status: Schema.Literal("canceled") }),
    Schema.Struct({ ...challenge, status: Schema.Literal("expired") }),
  ]),
  (table) =>
    table
      .index("by_creatorId", ["creatorId"])
      .index("by_creatorId_and_status", ["creatorId", "status"]),
);

export const EmailSubscribers = Convex.Table(
  "emailSubscribers",
  Schema.Struct({
    email: Schema.String,
    subscribedAt: Schema.Number,
    confirmed: Schema.Boolean,
    confirmationToken: Schema.optional(Schema.String),
    unsubscribeToken: Schema.String,
  }),
  (table) =>
    table
      .index("by_email", ["email"])
      .index("by_confirmation_token", ["confirmationToken"])
      .index("by_unsubscribe_token", ["unsubscribeToken"]),
);

/** The short codes of the sign-up and password reset emails (authEmails.ts). */
export const AuthEmailCodes = Convex.Table(
  "authEmailCodes",
  Schema.Struct({
    email: Schema.String,
    purpose: Schema.Literals(["signUp", "recovery"]),
    code: Schema.String,
    linkCode: Schema.String,
    attemptsLeft: Schema.Number,
    expiresAt: Schema.Number,
  }),
  (table) => table.index("email_and_purpose", ["email", "purpose"]),
);

export const schema = Convex.schema(
  AuthEmailCodes,
  Users,
  Games,
  Challenges,
  EmailSubscribers,
);

export type User = typeof Users.Document.Type;
export type Game = typeof Games.Document.Type;
export { Color };
