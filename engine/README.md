# ChessMerge engine

The rules of `lib/chessmerge.ts` in Rust, the computer opponent, and its tuner. The TypeScript rules stay the source of truth; this crate mirrors them and is checked against them.

## Check against TypeScript

The check starts Node, which runs the TypeScript rules, and reads its output through a pipe. It needs `node` and the repository's installed packages.

```sh
cargo build --release
# FEMN, moves and their order, king safety, the position after each move.
target/release/engine-check rules --positions 1000000 --generators 4
```

`cargo test --release` runs the same check on 3,000 fresh positions.

## Tune

```sh
target/release/tune-bot tune <state.json> <hours> --threads 14 --depth 3
target/release/tune-bot match <state.json> <pairs> --threads 14
```

`match` plays the averaged tuned numbers against `Weights::DEFAULT` one turn deeper than `--depth`. Numbers that win go into `Weights::DEFAULT` in `src/bot.rs`; then rebuild the WebAssembly file.

## WebAssembly

```sh
node scripts/build-engine.ts
```

It builds `src/components/chessmerge_engine.wasm`, which the app ships and CI rebuilds to check. `src/wasm.rs` describes the exports, and `src/components/botWorker.ts` uses them.

In the browser, a number of positions limits the search, not a time, so a level plays the same on a fast computer and on a slow phone. `src/components/computerLevel.ts` holds the number for each level.

## Where the engine differs

It refuses a position with two kings of one color or a king in a merged cell. The TypeScript rules accept both.
