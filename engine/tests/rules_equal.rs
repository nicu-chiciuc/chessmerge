//! Needs `node` and the repository's installed packages: the positions come
//! fresh from `scripts/engine-fixtures.ts`, which runs the TypeScript rules.

use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[test]
fn rules_equal_the_typescript_rules() {
    let seed = std::env::var("CHESSMERGE_FIXTURE_SEED").unwrap_or_else(|_| {
        let elapsed = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
        (elapsed.as_secs() % 1_000_000_000).to_string()
    });
    println!("fixture seed {seed}");
    let status = Command::new(env!("CARGO_BIN_EXE_engine-check"))
        .args(["rules", "--positions", "3000", "--seed", &seed])
        .status()
        .unwrap();
    assert!(status.success(), "the engine differs with seed {seed}");
}
