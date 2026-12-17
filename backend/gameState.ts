/** The JSON that `games` stores and that the browser submits as a move. */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  equalPositions,
  getAllMovesForCell,
  type GameState,
  type Move,
} from "../lib/chessmerge.ts";
import { refuse } from "./errors.ts";
import { Color } from "./tables.ts";

const PieceType = Schema.Literals(["p", "r", "n", "b", "q", "k"]);
const CastlingRights = Schema.Struct({
  short: Schema.Boolean,
  long: Schema.Boolean,
});

/** One piece, or two merged pieces of the same color. */
const Cell = Schema.mutable(
  Schema.Array(Schema.Struct({ color: Color, pieceType: PieceType })),
).check(
  Schema.isMaxLength(2),
  Schema.makeFilter((cell) =>
    cell.every((piece) => piece.color === cell[0].color),
  ),
);
const Row = Schema.mutable(Schema.Array(Cell)).check(
  Schema.isBetweenLength(8, 8),
);

const StoredGameState = Schema.Struct({
  board: Schema.mutable(Schema.Array(Row)).check(Schema.isBetweenLength(8, 8)),
  options: Schema.Struct({
    turn: Color,
    castlingRights: Schema.Struct({ w: CastlingRights, b: CastlingRights }),
    halfMoveClock: Schema.Number,
    fullMoveClock: Schema.Number,
    enPassantTarget: Schema.Null,
  }),
});

const BoardIndex = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 7 }),
);
const Position = Schema.Struct({ row: BoardIndex, col: BoardIndex });

const StoredMove = Schema.Struct({
  from: Position,
  to: Position,
  piece: Schema.String,
});
const SubmittedMove = Schema.Struct({
  ...StoredMove.fields,
  promotion: Schema.optional(Schema.Literals(["q", "r", "b", "n"])),
});

/** None for a state that this version cannot play on. */
export const readGameState = (json: string): Option.Option<GameState> =>
  Schema.decodeUnknownOption(Schema.fromJsonString(StoredGameState))(json);

/** The squares and the piece of the last move. */
export const LastMove = Schema.Struct({
  from: Schema.Struct({ row: Schema.Number, col: Schema.Number }),
  to: Schema.Struct({ row: Schema.Number, col: Schema.Number }),
  piece: Schema.String,
});

export const readLastMove = (moveHistory: ReadonlyArray<string>) =>
  Option.getOrNull(
    Schema.decodeUnknownOption(Schema.fromJsonString(StoredMove))(
      moveHistory.at(-1),
    ),
  );

/** The legal move that the player submitted, made from the rules and not from their input. */
export const legalMove = Effect.fn(function* (
  gameState: GameState,
  json: string,
) {
  const submitted = yield* Schema.decodeUnknownEffect(
    Schema.fromJsonString(SubmittedMove),
  )(json).pipe(Effect.mapError(() => refuse("Malformed move")));

  const piece = gameState.board[submitted.from.row][submitted.from.col][0];
  if (!piece) return yield* refuse("Illegal move");
  if (piece.color !== gameState.options.turn) {
    return yield* refuse("Cannot move an opponent piece");
  }

  const legal = getAllMovesForCell(submitted.from, gameState).find(
    (candidate) =>
      equalPositions(candidate.to, submitted.to) &&
      candidate.piece === submitted.piece,
  );
  // A promotion names its piece, and no other move does.
  if (!legal || Boolean(legal.isPromotion) !== Boolean(submitted.promotion)) {
    return yield* refuse("Illegal move");
  }
  const move: Move = submitted.promotion
    ? { ...legal, promotion: submitted.promotion }
    : legal;
  return move;
});
