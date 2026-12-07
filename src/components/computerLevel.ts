import type { GameState } from "../../lib/chessmerge.ts";

export const computerLevels = [1, 2, 3, 4, 5] as const;
export type ComputerLevel = (typeof computerLevels)[number];
export const defaultComputerLevel: ComputerLevel = 3;

/**
 * Positions the computer may examine for one move. A count, not a time, sets
 * the level, so a level plays the same on a fast computer and on a slow
 * phone. Each level examines 16 times more, which is about one more turn of
 * look-ahead: about 1, 2, 3 to 4, 5 and 6 turns.
 */
export const positionsForLevel: Record<ComputerLevel, number> = {
  1: 40,
  2: 640,
  3: 10_240,
  4: 163_840,
  5: 2_621_440,
};

/** The computer's move shows no sooner than this after its turn starts. */
export const minimumComputerWaitMs = 150;

/** What the page sends to `botWorker.ts`. */
export type ComputerRequest = { gameState: GameState; level: ComputerLevel };
