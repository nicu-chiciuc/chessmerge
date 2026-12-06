import {
  applyMove,
  getAllMovesForCell,
  hasKing,
  isInCheck,
} from "./chessmerge.ts";
import type { GameState, Move, PieceType } from "./chessmerge.ts";

/**
 * The numbers the bot uses to score a position, in hundredths of a pawn.
 * A merged cell scores as the sum of its two pieces, plus `mergeBonus`.
 * `scripts/tune-bot.ts` tunes every number except `pawn`, which fixes the scale.
 */
export type BotWeights = {
  pawn: number;
  knight: number;
  bishop: number;
  rook: number;
  queen: number;
  /** For each row a pawn has moved forward. */
  pawnAdvance: number;
  /** For each ring nearer the center, for knights and bishops. */
  minorCenter: number;
  /** For each ring nearer the center, for rooks and queens. */
  majorCenter: number;
  /** For each own pawn on the three squares in front of the king. */
  kingShelter: number;
  /** For each extra own pawn on a column. */
  doubledPawn: number;
  bishopPair: number;
  /** For each rook on a column without own pawns. */
  rookOpenFile: number;
  /** For each cell that holds two pieces. */
  mergeBonus: number;
};

export const defaultBotWeights: BotWeights = {
  pawn: 100,
  knight: 300,
  bishop: 320,
  rook: 500,
  queen: 900,
  pawnAdvance: 8,
  minorCenter: 10,
  majorCenter: 4,
  kingShelter: 12,
  doubledPawn: -15,
  bishopPair: 30,
  rookOpenFile: 15,
  mergeBonus: 0,
};

const mateScore = 1_000_000;
const maxQuiescenceDepth = 4;

function pieceValue(weights: BotWeights, pieceType: PieceType): number {
  switch (pieceType) {
    case "p":
      return weights.pawn;
    case "n":
      return weights.knight;
    case "b":
      return weights.bishop;
    case "r":
      return weights.rook;
    case "q":
      return weights.queen;
    case "k":
      return 0;
    default: {
      const exhaustive: never = pieceType;
      return exhaustive;
    }
  }
}

/** 3 on the four center squares, 0 on the edge. */
function centerRing(row: number, col: number): number {
  return 3 - Math.floor(Math.max(Math.abs(row - 3.5), Math.abs(col - 3.5)));
}

/** The score of the position for the side to move. */
export function evaluate(gameState: GameState, weights: BotWeights): number {
  let score = 0;
  const pawnsOnColumn = { w: Array(8).fill(0), b: Array(8).fill(0) };
  const bishops = { w: 0, b: 0 };
  const rookColumns: { color: "w" | "b"; col: number }[] = [];
  const kings: { color: "w" | "b"; row: number; col: number }[] = [];

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const cell = gameState.board[row][col];
      if (cell.length === 0) continue;
      const sign = cell[0].color === gameState.options.turn ? 1 : -1;
      if (cell.length === 2) score += sign * weights.mergeBonus;

      for (const piece of cell) {
        score += sign * pieceValue(weights, piece.pieceType);
        switch (piece.pieceType) {
          case "p":
            pawnsOnColumn[piece.color][col]++;
            score +=
              sign *
              weights.pawnAdvance *
              (piece.color === "w" ? 6 - row : row - 1);
            break;
          case "n":
            score += sign * weights.minorCenter * centerRing(row, col);
            break;
          case "b":
            bishops[piece.color]++;
            score += sign * weights.minorCenter * centerRing(row, col);
            break;
          case "r":
            rookColumns.push({ color: piece.color, col });
            score += sign * weights.majorCenter * centerRing(row, col);
            break;
          case "q":
            score += sign * weights.majorCenter * centerRing(row, col);
            break;
          case "k":
            kings.push({ color: piece.color, row, col });
            break;
          default: {
            const exhaustive: never = piece.pieceType;
            return exhaustive;
          }
        }
      }
    }
  }

  for (const color of ["w", "b"] as const) {
    const sign = color === gameState.options.turn ? 1 : -1;
    for (const count of pawnsOnColumn[color]) {
      if (count > 1) score += sign * weights.doubledPawn * (count - 1);
    }
    if (bishops[color] >= 2) score += sign * weights.bishopPair;
  }

  for (const rook of rookColumns) {
    if (pawnsOnColumn[rook.color][rook.col] === 0) {
      score +=
        (rook.color === gameState.options.turn ? 1 : -1) * weights.rookOpenFile;
    }
  }

  for (const king of kings) {
    const front = king.row + (king.color === "w" ? -1 : 1);
    if (front < 0 || front > 7) continue;
    let shelter = 0;
    for (let col = king.col - 1; col <= king.col + 1; col++) {
      if (col < 0 || col > 7) continue;
      for (const piece of gameState.board[front][col]) {
        if (piece.color === king.color && piece.pieceType === "p") shelter++;
      }
    }
    score +=
      (king.color === gameState.options.turn ? 1 : -1) *
      weights.kingShelter *
      shelter;
  }

  return score;
}

/** Every legal move for the side to move, with the same rules the board uses. */
export function legalMoves(gameState: GameState): Move[] {
  return movesForSideToMove(gameState, false);
}

function movesForSideToMove(
  gameState: GameState,
  skipKingSafety: boolean,
): Move[] {
  const moves: Move[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const cell = gameState.board[row][col];
      if (cell[0]?.color === gameState.options.turn) {
        moves.push(
          ...getAllMovesForCell({ row, col }, gameState, { skipKingSafety }),
        );
      }
    }
  }
  return moves;
}

/** The position after `move`, or null when the move leaves the mover's king attacked. */
function playIfSafe(gameState: GameState, move: Move): GameState | null {
  const next = applyMove(gameState, move);
  return isInCheck(next, gameState.options.turn) ? null : next;
}

function captureGain(
  gameState: GameState,
  move: Move,
  weights: BotWeights,
): number {
  let gain = 0;
  for (const piece of gameState.board[move.to.row][move.to.col]) {
    if (piece.color !== gameState.options.turn) {
      gain += pieceValue(weights, piece.pieceType);
    }
  }
  return gain;
}

function moveKey(move: Move): string {
  return `${move.from.row}${move.from.col}${move.to.row}${move.to.col}${move.piece}`;
}

class SearchTimeout extends Error {}

type SearchContext = {
  weights: BotWeights;
  deadline: number;
  rootMoves: Move[];
  bestMoveAtRoot: string | null;
};

function quiescence(
  gameState: GameState,
  alpha: number,
  beta: number,
  depth: number,
  context: SearchContext,
): number {
  const standPat = evaluate(gameState, context.weights);
  if (standPat >= beta || depth === 0) return standPat;
  if (standPat > alpha) alpha = standPat;

  const captures = movesForSideToMove(gameState, true)
    .map((move) => ({
      move,
      gain: captureGain(gameState, move, context.weights),
    }))
    .filter(({ gain }) => gain > 0)
    .sort((a, b) => b.gain - a.gain);

  for (const { move } of captures) {
    const next = playIfSafe(gameState, move);
    if (!next) continue;
    const score = -quiescence(next, -beta, -alpha, depth - 1, context);
    if (score >= beta) return score;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

function search(
  gameState: GameState,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
  context: SearchContext,
): number {
  if (performance.now() > context.deadline) {
    throw new SearchTimeout();
  }
  // Sandbox positions can leave a king where the other side can take it.
  if (!hasKing(gameState, gameState.options.turn)) {
    return -mateScore + ply;
  }
  if (depth === 0) {
    return quiescence(gameState, alpha, beta, maxQuiescenceDepth, context);
  }

  // The root uses the board's own legal moves, so the bot only plays moves
  // the board accepts. Deeper turns check king safety only for moves they try.
  const moves =
    ply === 0 ? context.rootMoves : movesForSideToMove(gameState, true);
  const firstKey = ply === 0 ? context.bestMoveAtRoot : null;
  const ordered = moves
    .map((move) => ({
      move,
      order:
        moveKey(move) === firstKey
          ? Number.MAX_SAFE_INTEGER
          : captureGain(gameState, move, context.weights) +
            (move.isPromotion ? context.weights.queen : 0),
    }))
    .sort((a, b) => b.order - a.order);

  let best = -Infinity;
  for (const { move } of ordered) {
    const next =
      ply === 0 ? applyMove(gameState, move) : playIfSafe(gameState, move);
    if (!next) continue;
    const score = -search(next, depth - 1, -beta, -alpha, ply + 1, context);
    if (score > best) {
      best = score;
      if (ply === 0) context.bestMoveAtRoot = moveKey(move);
    }
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }

  if (best === -Infinity) {
    return isInCheck(gameState, gameState.options.turn) ? -mateScore + ply : 0;
  }
  return best;
}

export type BotResult = { move: Move; depth: number; score: number } | null;

/**
 * Looks one more turn ahead each round until `timeMs` runs out or
 * `maxDepth` is reached, and returns the best move of the last full round.
 * Returns null when the side to move has no legal move.
 */
export function chooseMove(
  gameState: GameState,
  {
    weights = defaultBotWeights,
    timeMs = Infinity,
    maxDepth = 64,
  }: { weights?: BotWeights; timeMs?: number; maxDepth?: number } = {},
): BotResult {
  // The rules need both kings to test for check; sandbox positions may lack one.
  if (!hasKing(gameState, "w") || !hasKing(gameState, "b")) return null;
  const rootMoves = legalMoves(gameState);
  if (rootMoves.length === 0) return null;

  const context: SearchContext = {
    weights,
    deadline: performance.now() + timeMs,
    rootMoves,
    bestMoveAtRoot: null,
  };
  let result: BotResult = { move: rootMoves[0], depth: 0, score: 0 };

  for (let depth = 1; depth <= maxDepth; depth++) {
    try {
      const score = search(gameState, depth, -Infinity, Infinity, 0, context);
      const move = rootMoves.find((m) => moveKey(m) === context.bestMoveAtRoot);
      if (move) result = { move, depth, score };
      if (Math.abs(score) > mateScore - 1000) break;
    } catch (error) {
      if (error instanceof SearchTimeout) break;
      throw error;
    }
  }
  return result;
}
