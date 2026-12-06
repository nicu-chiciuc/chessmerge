import { describe, expect, it } from "vitest";

import { chooseMove } from "../lib/bot";
import { FEMN, formatPosition } from "../lib/chessmerge";

function bestMove(femn: string) {
  const result = chooseMove(FEMN.fromFEMNGame(femn), { maxDepth: 3 });
  return (
    result &&
    `${formatPosition(result.move.from)}${formatPosition(result.move.to)}`
  );
}

describe("chooseMove", () => {
  it("plays a mate in one", () => {
    expect(bestMove("k7/8/1K6/8/8/8/7Q/8 w - - 0 1")).toBe("h2h8");
  });

  it("takes a queen that nothing defends", () => {
    expect(bestMove("4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1")).toBe("d1d5");
  });

  it("returns null when the side to move has no legal move", () => {
    expect(bestMove("k7/2Q5/1K6/8/8/8/8/8 b - - 0 1")).toBeNull();
  });
});
