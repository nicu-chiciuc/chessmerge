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

## The scoring numbers

The bot scores a position with the 13 numbers of `Weights::DEFAULT` in `src/bot.rs`, in hundredths of a pawn. The search looks ahead and picks the move that leads to the best score.

| Name           | What it scores                                                                                   | Set by hand | Tuned |
| -------------- | ------------------------------------------------------------------------------------------------ | ----------: | ----: |
| `pawn`         | A pawn. It is fixed and sets the scale.                                                          |         100 |   100 |
| `knight`       | A knight                                                                                         |         300 |   282 |
| `bishop`       | A bishop                                                                                         |         320 |   346 |
| `rook`         | A rook                                                                                           |         500 |   505 |
| `queen`        | A queen                                                                                          |         900 |   895 |
| `pawnAdvance`  | Each row that a pawn is forward of its start row                                                 |           8 |    25 |
| `minorCenter`  | A knight or bishop, for each ring toward the center: 0 on the edge, 3 on the four center squares |          10 |    24 |
| `majorCenter`  | The same for a rook or queen                                                                     |           4 |     6 |
| `kingShelter`  | Each own pawn on the three squares in front of the king                                          |          12 |    11 |
| `doubledPawn`  | Each extra own pawn on one file                                                                  |         -15 |   -31 |
| `bishopPair`   | Two or more bishops                                                                              |          30 |    27 |
| `rookOpenFile` | A rook on a file with no own pawn                                                                |          15 |     5 |
| `mergeBonus`   | A merged cell, added to the sum of its two pieces                                                |           0 |    67 |

A piece in a merged cell scores as it does alone, so a merged pawn also gets `pawnAdvance`.

### How they were tuned

The tuned numbers come from one self-play run on 2026-12-07 (`tune-bot tune`, the SPSA method), which started from the numbers set by hand.

- One step moves each of the 12 numbers up or down at random (20 for a piece value, 5 for the others). That gives a "plus" set, and the opposite moves give a "minus" set.
- The two sets play two games from one random opening (four random moves), one game with each color. A game ends at checkmate, at stalemate, or as a draw after 200 moves.
- Each number then moves a little toward the set that scored more. The size of this move decreases during the run.
- The result is the average of the numbers over all steps after the first 2,000, rounded to whole numbers.

The run made 180,075 steps, which is 360,150 games, with 3 moves of look-ahead on 12 threads in 1 hour 54 minutes (Apple M4 Max).

### How they were checked

Each match is 6,000 games: 3,000 openings, each played with both colors, with 4 moves of look-ahead (one more than the tuning). A match has no randomness of its own, so the same numbers give the same result again.

| The tuned numbers against                                            | Score of the tuned numbers |
| -------------------------------------------------------------------- | -------------------------: |
| The numbers set by hand                                              |       67.5% (4,051 points) |
| The tuned numbers with `mergeBonus` 0                                |       68.1% (4,087 points) |
| The tuned numbers with the merge extra only for cells with a pawn    |       55.9% (3,354 points) |
| The tuned numbers with the merge extra only for cells without a pawn |     57.0% (3,418.5 points) |

The last two matches used a test build that is not in the repository.

The merge extra gives almost all of the gain, and cells with a pawn and cells without one each give about half of it. A merged cell moves as each of its two pieces, so it reaches more squares than the two pieces apart, and self-play values that at about two thirds of a pawn.

No match was played deeper than 4 moves of look-ahead. The top level in the browser looks about 6 moves ahead.

### The data

The release [`tuning-2026-12-07`](https://github.com/nicu-chiciuc/chessmerge/releases/tag/tuning-2026-12-07) holds the state file of the run (the numbers at every 500 steps), its log, and the output of each match. The run did not save its games.

## WebAssembly

```sh
node scripts/build-engine.ts
```

It builds `src/components/chessmerge_engine.wasm`, which the app ships and CI rebuilds to check. `src/wasm.rs` describes the exports, and `src/components/botWorker.ts` uses them.

In the browser, a number of positions limits the search, not a time, so a level plays the same on a fast computer and on a slow phone. `src/components/computerLevel.ts` holds the number for each level.

## Where the engine differs

It refuses a position with two kings of one color or a king in a merged cell. The TypeScript rules accept both.
