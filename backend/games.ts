import * as Convex from "@alchemy.run/convex/Server";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  applyMove,
  canAnyMoveCombatCheck,
  createInitialGameState,
  isInCheck,
} from "../lib/chessmerge.ts";
import { refuse, Refused } from "./errors.ts";
import {
  LastMove,
  legalMove,
  readGameState,
  readLastMove,
} from "./gameState.ts";
import { isDeletedUser, PublicPlayer, publicPlayer } from "./players.ts";
import { currentUser, requireUser } from "./session.ts";
import { Color, type Game, Games, type User, Users } from "./tables.ts";

const here = { main: import.meta.url };

const Winner = Schema.Literals(["w", "b", "draw"]);
const EndReason = Schema.Literals(["checkmate", "stalemate", "resignation"]);
const Players = Schema.Struct({ white: PublicPlayer, black: PublicPlayer });

/** A game between two players that can go on or was played to its end. */
type PlayableGame = Game & { blackPlayerId: typeof Users.Id.Type } & (
    | { status: "active"; winner?: undefined; gameEndReason?: undefined }
    | {
        status: "completed";
        winner: typeof Winner.Type;
        gameEndReason: typeof EndReason.Type;
      }
  );

/** Leaves out practice games, games with a clock and unfinished records from older versions. */
function isPlayable(game: Game): game is PlayableGame {
  if (
    game.blackPlayerId === undefined ||
    game.blackPlayerId === game.whitePlayerId ||
    game.isPracticeGame === true ||
    game.timeControl !== undefined
  ) {
    return false;
  }
  return game.status === "active"
    ? game.winner === undefined && game.gameEndReason === undefined
    : game.status === "completed" &&
        game.winner !== undefined &&
        Schema.is(EndReason)(game.gameEndReason);
}

const readPlayers = Effect.fn(function* (game: PlayableGame) {
  const [white, black] = yield* Effect.all([
    Users.get(game.whitePlayerId),
    Users.get(game.blackPlayerId),
  ]);
  const isGone = (user: Option.Option<User>) =>
    Option.isNone(user) || isDeletedUser(user.value);
  return {
    players: {
      white: publicPlayer(Option.getOrUndefined(white)),
      black: publicPlayer(Option.getOrUndefined(black)),
    },
    hasDeletedPlayer: isGone(white) || isGone(black),
  };
});

/** The game and the color of the signed-in player, who may act in it. */
const myGame = Effect.fn(function* (
  gameId: typeof Games.Id.Type,
  status: PlayableGame["status"],
) {
  const user = yield* requireUser;
  const game = Option.getOrUndefined(yield* Games.get(gameId));
  if (!game) return yield* refuse("Game not found");
  if (!isPlayable(game)) return yield* refuse("Game unavailable");
  if (game.status !== status) {
    return yield* refuse(`Game is not ${status}`);
  }
  const color =
    game.whitePlayerId === user._id
      ? "w"
      : game.blackPlayerId === user._id
        ? "b"
        : undefined;
  if (!color) return yield* refuse("Not a player in this game");

  const { hasDeletedPlayer } = yield* readPlayers(game);
  if (hasDeletedPlayer) return yield* refuse("Game unavailable");
  return { user, game, color } as const;
});

export const startGame = Effect.fn(function* (
  whitePlayerId: typeof Users.Id.Type,
  blackPlayerId: typeof Users.Id.Type,
) {
  return yield* Games.insert({
    whitePlayerId,
    blackPlayerId,
    status: "active",
    gameState: JSON.stringify(createInitialGameState()),
    moveHistory: [],
    lastMoveAt: yield* Clock.currentTimeMillis,
  });
});

class MakeMove extends Convex.Mutation<MakeMove>()("gameLogic:makeMove", {
  args: Schema.Struct({
    gameId: Games.Id,
    /** A `Move` of lib/chessmerge.ts, as JSON. */
    move: Schema.String,
  }),
  returns: Schema.Struct({
    success: Schema.Boolean,
    isCheck: Schema.Boolean,
    isCheckmate: Schema.Boolean,
  }),
  error: Refused,
}) {}

const MakeMoveLive = Layer.succeed(
  MakeMove,
  Effect.fn(function* ({ gameId, move: submitted }) {
    const { game, color } = yield* myGame(gameId, "active");
    const before = Option.getOrUndefined(readGameState(game.gameState));
    if (!before) return yield* refuse("Game unavailable");
    if (before.options.turn !== color) return yield* refuse("Not your turn");

    const move = yield* legalMove(before, submitted);
    const opponent = color === "w" ? "b" : "w";
    const after = applyMove(before, move);
    after.options.turn = opponent;

    const isCheck = isInCheck(after, opponent);
    const isOver = !canAnyMoveCombatCheck(after, opponent);
    yield* Games.patch(gameId, {
      gameState: JSON.stringify(after),
      moveHistory: [...game.moveHistory, JSON.stringify(move)],
      lastMoveAt: yield* Clock.currentTimeMillis,
      ...(isOver && {
        status: "completed",
        winner: isCheck ? color : "draw",
        gameEndReason: isCheck ? "checkmate" : "stalemate",
      }),
    });
    return { success: true, isCheck, isCheckmate: isCheck && isOver };
  }),
);

class ResignGame extends Convex.Mutation<ResignGame>()("gameLogic:resignGame", {
  args: Schema.Struct({ gameId: Games.Id }),
  returns: Schema.Null,
  error: Refused,
}) {}

const ResignGameLive = Layer.succeed(
  ResignGame,
  Effect.fn(function* ({ gameId }) {
    const { color } = yield* myGame(gameId, "active");
    yield* Games.patch(gameId, {
      status: "completed",
      winner: color === "w" ? "b" : "w",
      gameEndReason: "resignation",
      lastMoveAt: yield* Clock.currentTimeMillis,
    });
    return null;
  }),
);

class RequestRematch extends Convex.Mutation<RequestRematch>()(
  "gameLogic:requestRematch",
  {
    args: Schema.Struct({ gameId: Games.Id }),
    returns: Schema.Union([
      Schema.Struct({ status: Schema.Literal("waiting") }),
      Schema.Struct({ status: Schema.Literal("ready"), gameId: Games.Id }),
    ]),
    error: Refused,
  },
) {}

const RequestRematchLive = Layer.succeed(
  RequestRematch,
  Effect.fn(function* ({ gameId }) {
    const { user, game } = yield* myGame(gameId, "completed");
    if (game.rematchGameId) {
      return { status: "ready", gameId: game.rematchGameId } as const;
    }
    if (!game.rematchOfferedBy) {
      yield* Games.patch(gameId, { rematchOfferedBy: user._id });
    }
    if (!game.rematchOfferedBy || game.rematchOfferedBy === user._id) {
      return { status: "waiting" } as const;
    }

    // The players change colors.
    const rematchGameId = yield* startGame(
      game.blackPlayerId,
      game.whitePlayerId,
    );
    yield* Games.patch(gameId, { rematchGameId });
    return { status: "ready", gameId: rematchGameId } as const;
  }),
);

const gameView = {
  _id: Games.Id,
  playerColor: Schema.NullOr(Color),
  gameState: Schema.String,
  moveCount: Schema.Number,
  lastMove: Schema.NullOr(LastMove),
  lastMoveAt: Schema.Number,
  players: Players,
};

const RematchState = Schema.NullOr(
  Schema.Union([
    Schema.Struct({ status: Schema.Literal("available") }),
    Schema.Struct({ status: Schema.Literal("waiting") }),
    Schema.Struct({ status: Schema.Literal("offered") }),
    Schema.Struct({ status: Schema.Literal("ready"), gameId: Games.Id }),
  ]),
);

class GetGame extends Convex.Query<GetGame>()("gameLogic:getGame", {
  args: Schema.Struct({ gameId: Schema.String }),
  returns: Schema.NullOr(
    Schema.Union([
      Schema.Struct({
        ...gameView,
        rematch: Schema.Null,
        status: Schema.Literal("active"),
      }),
      Schema.Struct({
        ...gameView,
        rematch: RematchState,
        status: Schema.Literal("completed"),
        winner: Winner,
        gameEndReason: EndReason,
      }),
    ]),
  ),
}) {}

const GetGameLive = Layer.succeed(
  GetGame,
  Effect.fn(function* ({ gameId }) {
    const viewer = Option.getOrUndefined(yield* currentUser);
    const id = yield* Games.normalizeId(gameId);
    if (Option.isNone(id)) return null;
    const game = Option.getOrUndefined(yield* Games.get(id.value));
    if (!game || !isPlayable(game)) return null;
    if (Option.isNone(readGameState(game.gameState))) return null;

    const { players, hasDeletedPlayer } = yield* readPlayers(game);
    const playerColor =
      game.whitePlayerId === viewer?._id
        ? "w"
        : game.blackPlayerId === viewer?._id
          ? "b"
          : null;
    const view = {
      _id: game._id,
      playerColor,
      gameState: game.gameState,
      moveCount: game.moveHistory.length,
      lastMove: readLastMove(game.moveHistory),
      lastMoveAt: game.lastMoveAt,
      players,
    } as const;
    if (game.status === "active") {
      return { ...view, status: game.status, rematch: null };
    }

    const rematch = (): typeof RematchState.Type => {
      if (playerColor === null || hasDeletedPlayer) return null;
      if (game.rematchGameId) {
        return { status: "ready", gameId: game.rematchGameId };
      }
      if (!game.rematchOfferedBy) return { status: "available" };
      return game.rematchOfferedBy === viewer?._id
        ? { status: "waiting" }
        : { status: "offered" };
    };
    return {
      ...view,
      status: game.status,
      winner: game.winner,
      gameEndReason: game.gameEndReason,
      rematch: rematch(),
    };
  }),
);

const LIVE_GAMES = 6;

class ListLiveGames extends Convex.Query<ListLiveGames>()(
  "gameLogic:listLiveGames",
  {
    args: Schema.Struct({ activeSince: Schema.Number }),
    returns: Schema.Array(
      Schema.Struct({
        _id: Games.Id,
        lastMoveAt: Schema.Number,
        moveCount: Schema.Number,
        turn: Color,
        players: Players,
      }),
    ),
  },
) {}

const ListLiveGamesLive = Layer.succeed(
  ListLiveGames,
  Effect.fn(function* ({ activeSince }) {
    const candidates = yield* Games.query((q) =>
      q
        .withIndex("by_status_and_last_move", (r) =>
          r.eq("status", "active").gte("lastMoveAt", activeSince),
        )
        .order("desc"),
    ).take(24);

    const live: Array<(typeof ListLiveGames.returns.Type)[number]> = [];
    for (const game of candidates) {
      if (live.length === LIVE_GAMES) break;
      const state = readGameState(game.gameState);
      if (!isPlayable(game) || Option.isNone(state)) continue;
      const { players, hasDeletedPlayer } = yield* readPlayers(game);
      if (hasDeletedPlayer) continue;
      live.push({
        _id: game._id,
        lastMoveAt: game.lastMoveAt,
        moveCount: game.moveHistory.length,
        turn: state.value.options.turn,
        players,
      });
    }
    return live;
  }),
);

const gameSummary = {
  _id: Games.Id,
  lastMoveAt: Schema.Number,
  players: Players,
};

class ListGames extends Convex.Query<ListGames>()("gameLogic:listGames", {
  args: Schema.Struct({}),
  returns: Schema.Array(
    Schema.Union([
      Schema.Struct({ ...gameSummary, status: Schema.Literal("active") }),
      Schema.Struct({
        ...gameSummary,
        status: Schema.Literal("completed"),
        winner: Winner,
        gameEndReason: EndReason,
      }),
    ]),
  ),
}) {}

const ListGamesLive = Layer.succeed(
  ListGames,
  Effect.fn(function* () {
    const user = yield* currentUser;
    if (Option.isNone(user)) return [];

    const { _id } = user.value;
    const [white, black] = yield* Effect.all([
      Games.query((q) =>
        q
          .withIndex("by_player", (r) => r.eq("whitePlayerId", _id))
          .order("desc"),
      ).take(20),
      Games.query((q) =>
        q
          .withIndex("by_black_player", (r) => r.eq("blackPlayerId", _id))
          .order("desc"),
      ).take(20),
    ]);
    // A playable game has two different players, so no game is in both lists.
    const games = [...white, ...black]
      .filter(isPlayable)
      .sort((first, second) => second._creationTime - first._creationTime)
      .slice(0, 20);

    return yield* Effect.forEach(games, (game) =>
      readPlayers(game).pipe(
        Effect.map(({ players }) => {
          const summary = {
            _id: game._id,
            lastMoveAt: game.lastMoveAt,
            players,
          };
          return game.status === "active"
            ? { ...summary, status: game.status }
            : {
                ...summary,
                status: game.status,
                winner: game.winner,
                gameEndReason: game.gameEndReason,
              };
        }),
      ),
    );
  }),
);

/** Jobs that an older version scheduled can still call this. */
class CheckTimeout extends Convex.Mutation<CheckTimeout>()(
  "gameLogic:checkTimeout",
  {
    args: Schema.Struct({ gameId: Games.Id }),
    returns: Schema.Null,
    internal: true,
  },
) {}

export const makeMove = Convex.serve(MakeMove, here, MakeMoveLive);
export const resignGame = Convex.serve(ResignGame, here, ResignGameLive);
export const requestRematch = Convex.serve(
  RequestRematch,
  here,
  RequestRematchLive,
);
export const getGame = Convex.serve(GetGame, here, GetGameLive);
export const listLiveGames = Convex.serve(
  ListLiveGames,
  here,
  ListLiveGamesLive,
);
export const listGames = Convex.serve(ListGames, here, ListGamesLive);
export const checkTimeout = Convex.serve(
  CheckTimeout,
  here,
  Layer.succeed(CheckTimeout, () => Effect.succeed(null)),
);

export const gameFunctions = [
  makeMove,
  resignGame,
  requestRematch,
  getGame,
  listLiveGames,
  listGames,
  checkTimeout,
] as const;
