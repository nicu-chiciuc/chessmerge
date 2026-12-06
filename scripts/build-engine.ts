/**
 * Builds the computer opponent from `engine/` into
 * `src/components/chessmerge_engine.wasm`, which the app ships. CI runs it and
 * fails when the committed file differs. The paths of this machine are
 * replaced, so every machine builds the same bytes.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const engine = fileURLToPath(new URL("../engine", import.meta.url));
const cargoHome = process.env.CARGO_HOME ?? join(homedir(), ".cargo");

execFileSync(
  "cargo",
  [
    "build",
    "--profile",
    "wasm",
    "--target",
    "wasm32-unknown-unknown",
    "--lib",
    "--locked",
  ],
  {
    cwd: engine,
    stdio: "inherit",
    env: {
      ...process.env,
      RUSTFLAGS: `--remap-path-prefix=${engine}=/engine --remap-path-prefix=${cargoHome}=/cargo`,
    },
  },
);

copyFileSync(
  join(engine, "target/wasm32-unknown-unknown/wasm/chessmerge_engine.wasm"),
  fileURLToPath(
    new URL("../src/components/chessmerge_engine.wasm", import.meta.url),
  ),
);
