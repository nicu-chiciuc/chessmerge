/**
 * Runs the TypeScript bot and prints one JSON line for each search, so the
 * Rust bot can be compared with it:
 *
 *   node scripts/engine-bot-check.ts [--seed <n>] [--positions <n>] [--depths 2,3]
 *   node scripts/engine-bot-check.ts --timed <ms>
 *   node scripts/engine-bot-check.ts --pairs <n> [--seed <n>] [--depths 2]
 *
 * The first form searches positions of random games, and a few sandbox
 * positions, to each depth with the default numbers and with numbers that
 * have fractions. The second form gives the bot `<ms>` on the opening and on
 * positions of one bot game, to show how deep it gets. The third form plays
 * game pairs as `scripts/tune-bot.ts` plays them and prints the points.
 */
import { fileURLToPath } from "node:url";

import { chooseMove, defaultBotWeights, legalMoves } from "../lib/bot.ts";
import type { BotWeights } from "../lib/bot.ts";
import {
  FEMN,
  applyMove,
  createInitialGameState,
  isInCheck,
} from "../lib/chessmerge.ts";
import type { GameState } from "../lib/chessmerge.ts";
import { moveText, random, randomPositions } from "./engine-fixtures.ts";

const fractionWeights: BotWeights = {
  pawn: 100,
  knight: 316.35460600082354,
  bishop: 328.86008825427666,
  rook: 489.9367099465221,
  queen: 883.3386607757457,
  pawnAdvance: 4.701814087109626,
  minorCenter: 10.832405876747638,
  majorCenter: 5.550444959432784,
  kingShelter: 7.655762686386056,
  doubledPawn: -16.371033538670083,
  bishopPair: 26.88700646364716,
  rookOpenFile: 16.188246728033224,
  mergeBonus: 11.38378085843537,
};

/** Sandbox positions: mates, no legal move, a missing king, a king left to take. */
const sandboxPositions = [
  "k7/8/1K6/8/8/8/7Q/8 w - - 0 1",
  "4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1",
  "k7/2Q5/1K6/8/8/8/8/8 b - - 0 1",
  "8/8/8/8/8/8/8/4K3 w - - 0 1",
  "4k3/4Q3/8/8/8/8/8/4K3 w - - 0 1",
  "4k3/8/8/8/8/8/3q4/4K2R b K - 0 1",
  "r3k2r/8/8/8/8/8/8/R:N2K2R w KQkq - 0 1",
  "4k3/P:R6/8/8/8/8/8/4K3 w - - 0 1",
];

function weightValues(weights: BotWeights): number[] {
  return [
    weights.pawn,
    weights.knight,
    weights.bishop,
    weights.rook,
    weights.queen,
    weights.pawnAdvance,
    weights.minorCenter,
    weights.majorCenter,
    weights.kingShelter,
    weights.doubledPawn,
    weights.bishopPair,
    weights.rookOpenFile,
    weights.mergeBonus,
  ];
}

function searchLine(
  gameState: GameState,
  weights: BotWeights,
  limit: { maxDepth: number } | { timeMs: number },
): string {
  const start = performance.now();
  const result = chooseMove(gameState, { weights, ...limit });
  const ms = performance.now() - start;
  return `${JSON.stringify({
    femn: FEMN.toFEMNGame(gameState),
    weights: weightValues(weights),
    ...limit,
    move: result ? moveText(result.move) : null,
    score: result ? result.score : null,
    reached: result ? result.depth : null,
    ms,
  })}\n`;
}

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

function timed(timeMs: number) {
  let gameState = createInitialGameState();
  for (let ply = 0; ply <= 48; ply++) {
    if (ply % 12 === 0) {
      process.stdout.write(
        searchLine(gameState, defaultBotWeights, { timeMs }),
      );
    }
    const result = chooseMove(gameState, { maxDepth: 2 });
    if (!result) break;
    gameState = applyMove(gameState, result.move);
  }
}

function fixedDepth(seed: number, positions: number, depths: number[]) {
  const next = random(seed ^ 0x5eed);
  const gameStates = sandboxPositions.map((femn) => FEMN.fromFEMNGame(femn));
  for (const { gameState } of randomPositions(seed)) {
    if (gameStates.length >= positions) break;
    // One position in twenty, so they come from many games.
    if (next() < 0.05) gameStates.push(gameState);
  }
  for (const gameState of gameStates) {
    for (const weights of [defaultBotWeights, fractionWeights]) {
      for (const maxDepth of depths) {
        process.stdout.write(searchLine(gameState, weights, { maxDepth }));
      }
    }
  }
}

/** The random numbers, openings and games of `scripts/tune-bot.ts`. */
function tunerRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function playGame(
  opening: GameState,
  white: BotWeights,
  black: BotWeights,
  depth: number,
): number {
  let gameState = opening;
  for (let ply = 0; ply < 200; ply++) {
    const weights = gameState.options.turn === "w" ? white : black;
    const result = chooseMove(gameState, { weights, maxDepth: depth });
    if (!result) {
      if (!isInCheck(gameState, gameState.options.turn)) return 0.5;
      return gameState.options.turn === "w" ? 0 : 1;
    }
    gameState = applyMove(gameState, result.move);
  }
  return 0.5;
}

function pairs(firstSeed: number, count: number, depth: number) {
  for (let seed = firstSeed; seed < firstSeed + count; seed++) {
    const next = tunerRandom(seed);
    let opening = createInitialGameState();
    for (let ply = 0; ply < 4; ply++) {
      const moves = legalMoves(opening);
      opening = applyMove(opening, moves[Math.floor(next() * moves.length)]);
    }
    const start = performance.now();
    const points =
      playGame(opening, fractionWeights, defaultBotWeights, depth) +
      (1 - playGame(opening, defaultBotWeights, fractionWeights, depth));
    process.stdout.write(
      `${JSON.stringify({
        pairSeed: seed,
        depth,
        a: weightValues(fractionWeights),
        b: weightValues(defaultBotWeights),
        opening: FEMN.toFEMNGame(opening),
        points,
        ms: performance.now() - start,
      })}\n`,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const timeMs = option("--timed");
  const pairCount = option("--pairs");
  const depths = (option("--depths") ?? "2,3").split(",").map(Number);
  if (timeMs) {
    timed(Number(timeMs));
  } else if (pairCount) {
    // Each generator gets its own thousand seeds.
    pairs(Number(option("--seed") ?? 1) * 1000, Number(pairCount), depths[0]);
  } else {
    fixedDepth(
      Number(option("--seed") ?? 1),
      Number(option("--positions") ?? 100),
      depths,
    );
  }
}
