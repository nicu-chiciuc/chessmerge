/**
 * Plays random games with the TypeScript rules and prints one JSON line for
 * each new position, so the Rust engine can be compared with the rules:
 *
 *   node scripts/engine-fixtures.ts [--seed <n>] [--positions <n>]
 *
 * A line holds the position (`femn`), whether the side to move is in check,
 * every legal move with the position after it, every move before the
 * king-safety test (`pseudo`), and for each of those whether it leaves the
 * mover's king safe (`safe`, a string of 1 and 0). Without `--positions` it
 * prints until its output closes.
 *
 * The games favor merges, moves of two pieces, castling, promotions and
 * checks, so the unusual rules come up often.
 */
import { fileURLToPath } from "node:url";

import {
  FEMN,
  applyMove,
  createEmptyGameState,
  createInitialGameState,
  formatPosition,
  getAllMovesForCell,
  isInCheck,
} from "../lib/chessmerge.ts";
import type {
  GameState,
  Move,
  PieceColor,
  PieceType,
} from "../lib/chessmerge.ts";

export function moveText(move: Move): string {
  const promotion =
    move.isPromotion && move.promotion ? ` =${move.promotion}` : "";
  return `${formatPosition(move.from)}${formatPosition(move.to)} ${move.piece} ${move.type}${promotion}`;
}

export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function movesOfSideToMove(
  gameState: GameState,
  skipKingSafety: boolean,
): Move[] {
  const moves: Move[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      if (gameState.board[row][col][0]?.color === gameState.options.turn) {
        moves.push(
          ...getAllMovesForCell({ row, col }, gameState, { skipKingSafety }),
        );
      }
    }
  }
  return moves;
}

function otherColor(color: PieceColor): PieceColor {
  return color === "w" ? "b" : "w";
}

/** How much a game favors each kind of move. */
type Style = {
  merge: number;
  pair: number;
  capture: number;
  pawn: number;
  king: number;
  castle: number;
  promotion: number;
  /** The chance of looking for a checking move first. */
  check: number;
};

function pick<T>(next: () => number, values: readonly T[]): T {
  return values[Math.floor(next() * values.length)];
}

function randomStyle(next: () => number): Style {
  return {
    merge: pick(next, [1, 4, 12]),
    pair: pick(next, [1, 3, 8]),
    capture: pick(next, [0.3, 1, 3]),
    pawn: pick(next, [1, 3]),
    king: pick(next, [0.2, 1]),
    castle: pick(next, [1, 30]),
    promotion: pick(next, [1, 20]),
    check: pick(next, [0, 0.3, 0.7]),
  };
}

function chooseMove(
  gameState: GameState,
  moves: Move[],
  style: Style,
  next: () => number,
): Move {
  const turn = gameState.options.turn;
  if (next() < style.check) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const move = pick(next, moves);
      if (isInCheck(applyMove(gameState, move), otherColor(turn))) return move;
    }
  }

  const weights = moves.map((move) => {
    let weight = 1;
    if (move.type === "merge") weight *= style.merge;
    if (move.type === "castle") weight *= style.castle;
    if (move.piece.length === 2) weight *= style.pair;
    if (move.piece === "p") weight *= style.pawn;
    if (move.piece === "k" && move.type === "base") weight *= style.king;
    if (move.isPromotion) weight *= style.promotion;
    if (gameState.board[move.to.row][move.to.col].length > 0) {
      if (move.type === "base") weight *= style.capture;
    }
    return weight;
  });
  let target = next() * weights.reduce((sum, weight) => sum + weight, 0);
  for (let index = 0; index < moves.length; index++) {
    target -= weights[index];
    if (target < 0) return moves[index];
  }
  return moves[moves.length - 1];
}

/** The initial position with some pieces taken off, so lines open early. */
function thinnedStart(next: () => number): GameState {
  const gameState = createInitialGameState();
  const keep = 0.3 + next() * 0.6;
  for (const row of gameState.board) {
    for (let col = 0; col < 8; col++) {
      const pieceType = row[col][0]?.pieceType;
      if (
        pieceType &&
        pieceType !== "k" &&
        pieceType !== "r" &&
        next() > keep
      ) {
        row[col] = [];
      }
    }
  }
  return gameState;
}

/**
 * Kings at home, rooks mostly in their corners, and other pieces anywhere,
 * some merged. Castling rights stay on even when a corner has no rook, as in
 * a board edited by hand.
 */
function scatteredStart(next: () => number): GameState {
  const gameState = createEmptyGameState();
  const { board } = gameState;
  const pieceTypes: PieceType[] = ["p", "p", "p", "n", "b", "r", "q"];

  for (const color of ["w", "b"] as const) {
    const homeRow = color === "w" ? 7 : 0;
    board[homeRow][4] = [{ color, pieceType: "k" }];
    for (const col of [0, 7]) {
      if (next() < 0.8) board[homeRow][col] = [{ color, pieceType: "r" }];
    }
    const pieces = 2 + Math.floor(next() * 10);
    for (let index = 0; index < pieces; index++) {
      const pieceType = pick(next, pieceTypes);
      const row = Math.floor(next() * 8);
      const col = Math.floor(next() * 8);
      const cell = board[row][col];
      // A pawn on its last row would have promoted.
      if (pieceType === "p" && row === (color === "w" ? 0 : 7)) continue;
      if (cell.length === 0) {
        board[row][col] = [{ color, pieceType }];
      } else if (
        cell.length === 1 &&
        cell[0].color === color &&
        cell[0].pieceType !== "k"
      ) {
        cell.push({ color, pieceType });
      }
    }
  }
  return gameState;
}

function startPosition(next: () => number): GameState {
  for (;;) {
    const kind = next();
    const gameState =
      kind < 0.45
        ? createInitialGameState()
        : kind < 0.7
          ? thinnedStart(next)
          : scatteredStart(next);
    gameState.options.turn = next() < 0.5 ? "w" : "b";
    // The side that just moved cannot be in check.
    if (!isInCheck(gameState, otherColor(gameState.options.turn))) {
      return gameState;
    }
  }
}

function pieceCount(gameState: GameState): number {
  let count = 0;
  for (const row of gameState.board) {
    for (const cell of row) count += cell.length;
  }
  return count;
}

export type FixtureLine = {
  femn: string;
  inCheck: boolean;
  legal: [move: string, after: string][];
  pseudo: string[];
  safe: string;
};

function fixtureLine(gameState: GameState, legal: Move[]): FixtureLine {
  const turn = gameState.options.turn;
  const pseudo = movesOfSideToMove(gameState, true);
  return {
    femn: FEMN.toFEMNGame(gameState),
    inCheck: isInCheck(gameState, turn),
    legal: legal.map((move) => [
      moveText(move),
      FEMN.toFEMNGame(applyMove(gameState, move)),
    ]),
    pseudo: pseudo.map(moveText),
    safe: pseudo
      .map((move) => (isInCheck(applyMove(gameState, move), turn) ? "0" : "1"))
      .join(""),
  };
}

/** Yields each position of endless random games, with its legal moves. */
export function* randomPositions(
  seed: number,
): Generator<{ gameState: GameState; legal: Move[] }> {
  const next = random(seed);
  for (;;) {
    let gameState = startPosition(next);
    const style = randomStyle(next);
    for (let ply = 0; ply < 250; ply++) {
      const legal = movesOfSideToMove(gameState, false);
      yield { gameState, legal };
      if (legal.length === 0 || pieceCount(gameState) <= 3) break;
      gameState = applyMove(
        gameState,
        chooseMove(gameState, legal, style, next),
      );
    }
  }
}

function numberOption(name: string, fallback: number): number {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : Number(process.argv[index + 1]);
}

async function main() {
  const seed = numberOption("--seed", 1);
  const positions = numberOption("--positions", Infinity);
  const seen = new Set<string>();
  // The reader closes the pipe when it has enough.
  process.stdout.on("error", () => process.exit(0));

  for (const { gameState, legal } of randomPositions(seed)) {
    const femn = FEMN.toFEMNGame(gameState);
    if (seen.has(femn)) continue;
    seen.add(femn);
    const line = `${JSON.stringify(fixtureLine(gameState, legal))}\n`;
    if (!process.stdout.write(line)) {
      await new Promise((resolve) => process.stdout.once("drain", resolve));
    }
    if (seen.size >= positions) break;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
