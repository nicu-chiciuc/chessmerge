/**
 * Runs the TypeScript bot and prints one JSON line for each search, so the
 * Rust bot can be compared with it:
 *
 *   node scripts/engine-bot-check.ts [--seed <n>] [--positions <n>] [--depths 2,3]
 *   node scripts/engine-bot-check.ts --timed <ms>
 *
 * The first form searches positions of random games, and a few sandbox
 * positions, to each depth with the default numbers and with numbers that
 * have fractions. The second form gives the bot `<ms>` on the opening and on
 * positions of one bot game, to show how deep it gets.
 */
import { fileURLToPath } from "node:url";

import { chooseMove, defaultBotWeights } from "../lib/bot.ts";
import type { BotWeights } from "../lib/bot.ts";
import { FEMN, applyMove, createInitialGameState } from "../lib/chessmerge.ts";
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const timeMs = option("--timed");
  if (timeMs) {
    timed(Number(timeMs));
  } else {
    fixedDepth(
      Number(option("--seed") ?? 1),
      Number(option("--positions") ?? 100),
      (option("--depths") ?? "2,3").split(",").map(Number),
    );
  }
}
