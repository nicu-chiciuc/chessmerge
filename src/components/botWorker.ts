import { chooseMove } from "../../lib/bot.ts";
import type { GameState } from "../../lib/chessmerge.ts";

const thinkingTimeMs = 1500;

self.onmessage = (event: MessageEvent<GameState>) => {
  const result = chooseMove(event.data, { timeMs: thinkingTimeMs });
  self.postMessage(result?.move ?? null);
};
