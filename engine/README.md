# ChessMerge engine

The rules of `lib/chessmerge.ts` and the bot of `lib/bot.ts` in Rust. The TypeScript rules stay the source of truth; this crate mirrors them and is checked against them.

## Check against TypeScript

Both checks start Node, which runs the TypeScript side, and read its output through a pipe. They need `node` and the repository's installed packages.

```sh
cargo build --release
# Rules: FEMN, moves and their order, king safety, the position after each move.
target/release/engine-check rules --positions 1000000 --generators 4
# Bot: the move, score and depth of each search; then whole game pairs.
target/release/engine-check bot --positions 500 --generators 4 --depths 2,3
target/release/engine-check bot --pairs 6 --generators 4
# How deep each bot gets in the same time.
target/release/engine-check bot --timed 1500
```

`cargo test --release` runs the rules check on 3,000 fresh positions.

## Tune

```sh
target/release/tune-bot tune <state.json> <hours> --threads 14 --depth 3
target/release/tune-bot match <state.json> <pairs> --threads 14
```

It does what `scripts/tune-bot.ts` does and shares its state file.

## WebAssembly

```sh
cargo build --profile wasm --target wasm32-unknown-unknown --lib
# target/wasm32-unknown-unknown/wasm/chessmerge_engine.wasm
```

`src/wasm.rs` describes the exports. From Node, in the repository root:

```js
import { readFile } from "node:fs/promises";

const bytes = await readFile("engine/target/wasm32-unknown-unknown/wasm/chessmerge_engine.wasm");
const clock = { env: { now_ms: () => performance.now() } };
const engine = (await WebAssembly.instantiate(bytes, clock)).instance.exports;

function chooseMove(femn, weights, timeMs, maxDepth = 0) {
  const input = new Uint8Array(engine.memory.buffer, engine.input_ptr(), 256);
  const { written } = new TextEncoder().encodeInto(femn, input);
  if (weights) new Float64Array(engine.memory.buffer, engine.weights_ptr(), 13).set(weights);
  const length = engine.choose_move(written, timeMs, maxDepth);
  if (length <= 0) return null; // 0: no move to play, -1: the engine cannot read the position
  const output = new Uint8Array(engine.memory.buffer, engine.output_ptr(), length);
  const [squares, piece, type, promotion] = new TextDecoder().decode(output).split(",");
  const move = { from: squares.slice(0, 2), to: squares.slice(2), piece, type, promotion };
  return { move, depth: engine.result_depth(), score: engine.result_score() };
}

console.log(chooseMove("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", null, 1500));
```

`weights` is the 13 numbers of `BotWeights` in field order; `null` keeps the last ones (the defaults at first).

## Where the engine differs

It refuses a position with two kings of one color or a king in a merged cell. The TypeScript rules accept both.
