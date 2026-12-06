/**
 * Tunes the bot's scoring numbers by self-play (SPSA, the method Stockfish's
 * fishtest uses). Each step plays a game pair from a random opening between
 * the current numbers moved a little up and the same numbers moved a little
 * down, then moves the numbers toward the side that won.
 *
 *   node scripts/tune-bot.ts tune <state.json> <hours>
 *   node scripts/tune-bot.ts match <state.json> <pairs>
 *
 * `tune` continues from <state.json> when it exists. `match` plays the
 * averaged tuned numbers against `defaultBotWeights` one turn deeper.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { Worker, isMainThread, parentPort } from "node:worker_threads";

import {
  applyMove,
  createInitialGameState,
  isInCheck,
} from "../lib/chessmerge.ts";
import type { GameState } from "../lib/chessmerge.ts";
import { chooseMove, defaultBotWeights, legalMoves } from "../lib/bot.ts";
import type { BotWeights } from "../lib/bot.ts";

const tuneDepth = 2;
const openingPlies = 4;
const maxPlies = 200;

type Job = { a: BotWeights; b: BotWeights; seed: number; depth: number };
/** Points for `a` over the two games of the pair: 0, 0.5, ..., 2. */
type JobResult = { pointsForA: number };

type TuningState = {
  weights: BotWeights;
  steps: number;
  /** Sum of `weights` over the second half of the steps so far. */
  averageSum: BotWeights;
  averageCount: number;
  pairsForPlus: number;
  history: { at: string; steps: number; weights: BotWeights }[];
};

const keys = [
  "knight",
  "bishop",
  "rook",
  "queen",
  "pawnAdvance",
  "minorCenter",
  "majorCenter",
  "kingShelter",
  "doubledPawn",
  "bishopPair",
  "rookOpenFile",
  "mergeBonus",
] as const satisfies readonly (keyof BotWeights)[];

type TunedKey = (typeof keys)[number];

function mapWeights(value: (key: TunedKey) => number): BotWeights {
  const result = { ...defaultBotWeights };
  for (const key of keys) result[key] = value(key);
  return result;
}

/** How far each number moves for a test, in hundredths of a pawn. */
function perturbation(key: TunedKey): number {
  return ["knight", "bishop", "rook", "queen"].includes(key) ? 20 : 5;
}

function clamp(key: TunedKey, value: number): number {
  if (["knight", "bishop", "rook", "queen"].includes(key)) {
    return Math.min(2000, Math.max(50, value));
  }
  return Math.min(200, Math.max(-200, value));
}

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** 1 when white wins, 0 when black wins, 0.5 for a draw. */
function playGame(
  opening: GameState,
  white: BotWeights,
  black: BotWeights,
  depth: number,
): number {
  let gameState = opening;
  for (let ply = 0; ply < maxPlies; ply++) {
    const weights = gameState.options.turn === "w" ? white : black;
    const result = chooseMove(gameState, { weights, maxDepth: depth });
    if (!result) {
      // No legal move: the mover is checkmated when in check, else stalemate.
      if (!isInCheck(gameState, gameState.options.turn)) return 0.5;
      return gameState.options.turn === "w" ? 0 : 1;
    }
    gameState = applyMove(gameState, result.move);
  }
  return 0.5;
}

function randomOpening(seed: number): GameState {
  const next = random(seed);
  let gameState = createInitialGameState();
  for (let ply = 0; ply < openingPlies; ply++) {
    const moves = legalMoves(gameState);
    gameState = applyMove(gameState, moves[Math.floor(next() * moves.length)]);
  }
  return gameState;
}

function playPair(job: Job): JobResult {
  const opening = randomOpening(job.seed);
  const first = playGame(opening, job.a, job.b, job.depth);
  const second = 1 - playGame(opening, job.b, job.a, job.depth);
  return { pointsForA: first + second };
}

if (!isMainThread) {
  parentPort?.on("message", (job: Job) => {
    parentPort?.postMessage(playPair(job));
  });
} else {
  await main();
}

async function main() {
  const [command, statePath, amount] = process.argv.slice(2);
  if (!statePath || !amount || (command !== "tune" && command !== "match")) {
    throw new Error(
      "Usage: node scripts/tune-bot.ts tune <state.json> <hours> | match <state.json> <pairs>",
    );
  }

  const workerCount = Math.max(1, availableParallelism() - 5);
  const workers = Array.from(
    { length: workerCount },
    () => new Worker(new URL(import.meta.url)),
  );
  const run = (worker: Worker, job: Job) =>
    new Promise<JobResult>((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.postMessage(job);
    });

  if (command === "tune") {
    await tune(statePath, Number(amount), workers, run);
  } else {
    await match(statePath, Number(amount), workers, run);
  }
  await Promise.all(workers.map((worker) => worker.terminate()));
}

function loadState(statePath: string): TuningState {
  if (existsSync(statePath)) {
    const parsed: TuningState = JSON.parse(readFileSync(statePath, "utf8"));
    return parsed;
  }
  return {
    weights: { ...defaultBotWeights },
    steps: 0,
    averageSum: mapWeights(() => 0),
    averageCount: 0,
    pairsForPlus: 0,
    history: [],
  };
}

function averagedWeights(state: TuningState): BotWeights {
  if (state.averageCount === 0) return state.weights;
  return mapWeights((key) =>
    Math.round(state.averageSum[key] / state.averageCount),
  );
}

async function tune(
  statePath: string,
  hours: number,
  workers: Worker[],
  run: (worker: Worker, job: Job) => Promise<JobResult>,
) {
  const state = loadState(statePath);
  const deadline = Date.now() + hours * 3_600_000;
  const next = random(Date.now());

  const save = () => {
    state.history.push({
      at: new Date().toISOString(),
      steps: state.steps,
      weights: averagedWeights(state),
    });
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
    console.log(
      `${new Date().toISOString()} steps ${state.steps} averaged ${JSON.stringify(averagedWeights(state))}`,
    );
  };

  await Promise.all(
    workers.map(async (worker) => {
      while (Date.now() < deadline) {
        const signs = new Map(
          keys.map((key) => [key, next() < 0.5 ? -1 : 1]),
        );
        const sign = (key: TunedKey) => signs.get(key) ?? 0;
        const plus = mapWeights(
          (key) => state.weights[key] + sign(key) * perturbation(key),
        );
        const minus = mapWeights(
          (key) => state.weights[key] - sign(key) * perturbation(key),
        );
        const { pointsForA } = await run(worker, {
          a: plus,
          b: minus,
          seed: Math.floor(next() * 2 ** 31),
          depth: tuneDepth,
        });
        const outcome = pointsForA - 1; // -1 .. 1
        // Large steps first, smaller steps as the numbers settle.
        const learningRate = 0.02 * (5000 / (5000 + state.steps)) ** 0.6;
        if (outcome > 0) state.pairsForPlus++;
        for (const key of keys) {
          state.weights[key] = clamp(
            key,
            state.weights[key] +
              learningRate * outcome * sign(key) * perturbation(key) * 2,
          );
        }
        state.steps++;
        // Average only the later half of the run, after the start drifts out.
        if (state.steps > 2000) {
          state.averageCount++;
          for (const key of keys) state.averageSum[key] += state.weights[key];
        }
        if (state.steps % 500 === 0) save();
      }
    }),
  );
  save();
}

async function match(
  statePath: string,
  pairs: number,
  workers: Worker[],
  run: (worker: Worker, job: Job) => Promise<JobResult>,
) {
  const tuned = averagedWeights(loadState(statePath));
  let played = 0;
  let points = 0;
  let nextSeed = 1;
  await Promise.all(
    workers.map(async (worker) => {
      while (nextSeed <= pairs) {
        const seed = nextSeed++;
        const { pointsForA } = await run(worker, {
          a: tuned,
          b: defaultBotWeights,
          seed,
          depth: tuneDepth + 1,
        });
        points += pointsForA;
        played += 2;
      }
    }),
  );
  const share = points / played;
  const elo = -400 * Math.log10(1 / share - 1);
  console.log(
    `tuned scored ${points} of ${played} games (${(share * 100).toFixed(1)}%, about ${elo.toFixed(0)} Elo) against the default numbers`,
  );
  console.log(JSON.stringify(tuned));
}
