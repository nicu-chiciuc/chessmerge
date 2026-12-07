import { FEMN, getAllMovesForCell } from "../../lib/chessmerge.ts";
import type { GameState, Move, Position } from "../../lib/chessmerge.ts";
import engineUrl from "./chessmerge_engine.wasm?url";
import { positionsForLevel } from "./computerLevel.ts";
import type { ComputerLevel, ComputerRequest } from "./computerLevel.ts";

/** The exports `engine/src/wasm.rs` describes. */
const engine = WebAssembly.instantiateStreaming(fetch(engineUrl)).then(
  ({ instance }) => {
    const { memory, input_ptr, output_ptr, choose_move } = instance.exports;
    if (
      !(memory instanceof WebAssembly.Memory) ||
      typeof input_ptr !== "function" ||
      typeof output_ptr !== "function" ||
      typeof choose_move !== "function"
    ) {
      throw new Error("The engine file lacks the expected exports.");
    }
    return { memory, input_ptr, output_ptr, choose_move };
  },
);

function square(text: string): Position {
  return { row: 8 - Number(text[1]), col: text.charCodeAt(0) - 97 };
}

/**
 * The engine answers `<from><to>,<piece>,<type>,<promotion>`, for example
 * `e7e8,pn,base,q`. The board's own legal move with the same squares and
 * piece is the move to play.
 */
async function chooseMove(
  gameState: GameState,
  level: ComputerLevel,
): Promise<Move | null> {
  const { memory, input_ptr, output_ptr, choose_move } = await engine;
  const input = new Uint8Array(memory.buffer, input_ptr(), 256);
  const { written } = new TextEncoder().encodeInto(
    FEMN.toFEMNGame(gameState),
    input,
  );
  const length: number = choose_move(written, positionsForLevel[level], 0);
  if (length <= 0) {
    return null;
  }

  const [squares, piece] = new TextDecoder()
    .decode(new Uint8Array(memory.buffer, output_ptr(), length))
    .split(",");
  const from = square(squares.slice(0, 2));
  const to = square(squares.slice(2, 4));
  return (
    getAllMovesForCell(from, gameState).find(
      (move) =>
        move.to.row === to.row &&
        move.to.col === to.col &&
        move.piece === piece,
    ) ?? null
  );
}

self.onmessage = async (event: MessageEvent<ComputerRequest>) => {
  self.postMessage(await chooseMove(event.data.gameState, event.data.level));
};
